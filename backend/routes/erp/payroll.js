'use strict';
const express = require('express');
const db = require('../../db');
const { requireErpAuth, requireModulePermission } = require('../../middleware/erpAuth');
const { submitForApproval } = require('../../services/approvalEngine');
const { encryptText, decryptText } = require('../../services/cryptoService');
const { logAudit } = require('../../services/auditService');
const { notifyUser } = require('../../services/notificationService');
const { calculateRun, money } = require('../../services/payrollCalculator');
const PDFDocument = require('pdfkit');

const router = express.Router();
const MODULE = 'future_payroll';
router.use(requireErpAuth());

function can(req, action) { return req.permissions?.[MODULE]?.actions?.includes(action); }
async function runInScope(runId, req, client = db) {
  if (req.permissionScope === 'all') return true;
  const params = [runId];
  let scope;
  if (req.permissionScope === 'department') {
    params.push(req.erpUser.department_id || 0);
    scope = `department_id=$${params.length}`;
  } else if (req.permissionScope === 'own') {
    params.push(req.erpUser.id);
    scope = `user_id=$${params.length}`;
  } else return false;
  const found = await client.get(`SELECT 1 FROM erp_payroll_items WHERE run_id=$1 AND ${scope} LIMIT 1`, params);
  if (!found) return false;
  if (req.permissionScope === 'department') {
    const outside = await client.get('SELECT 1 FROM erp_payroll_items WHERE run_id=$1 AND department_id IS DISTINCT FROM $2 LIMIT 1', [runId, req.erpUser.department_id || 0]);
    return !outside;
  }
  return true;
}
function safeProfile(row) {
  const { bank_account_enc, kra_pin_enc, nssf_number_enc, shif_number_enc, ...safe } = row;
  return { ...safe, bank_account: bank_account_enc ? `••••${(decryptText(bank_account_enc)||'').slice(-4)}` : '', kra_pin: kra_pin_enc ? '••••••••' : '', nssf_number: nssf_number_enc ? '••••' : '', shif_number: shif_number_enc ? '••••' : '' };
}
async function activeRates(date) {
  const rows = await db.all(`SELECT * FROM erp_payroll_rate_rules WHERE is_active=TRUE AND effective_from <= $1::date AND (effective_to IS NULL OR effective_to >= $1::date) ORDER BY code,effective_from DESC`, [date]);
  const latest = Object.create(null);
  for (const row of rows) if (!latest[row.code]) latest[row.code] = row;
  return latest;
}

router.get('/rates', requireModulePermission(MODULE, 'view'), async (_req, res, next) => {
  try { res.json(await db.all('SELECT id,code,display_name,rule_type,rules,effective_from,effective_to,source_url,notes,is_active,is_confirmed,confirmed_at FROM erp_payroll_rate_rules ORDER BY code,effective_from DESC')); }
  catch (e) { next(e); }
});

router.put('/rates/:id', requireModulePermission(MODULE, 'administer'), async (req, res, next) => {
  try {
    const b = req.body || {};
    const row = await db.get(`UPDATE erp_payroll_rate_rules SET rules=$1, effective_from=$2::date, effective_to=$3::date, notes=$4, source_url=$5, is_confirmed=FALSE, confirmed_by=NULL, confirmed_at=NULL WHERE id=$6 RETURNING *`, [JSON.stringify(b.rules || {}), b.effective_from, b.effective_to || null, String(b.notes || ''), String(b.source_url || ''), req.params.id]);
    if (!row) return res.status(404).json({ error: 'Payroll rate rule not found.' });
    await logAudit(db, { actor: req.erpUser, req, moduleCode: MODULE, recordType: 'payroll_rate_rule', recordId: String(row.id), action: 'edit', newValues: { code: row.code, rules: row.rules, effective_from: row.effective_from, is_confirmed: false } });
    res.json(row);
  } catch (e) { next(e); }
});

router.post('/rates/:id/confirm', requireModulePermission(MODULE, 'administer'), async (req, res, next) => {
  try {
    const row = await db.get('UPDATE erp_payroll_rate_rules SET is_confirmed=TRUE, confirmed_by=$1, confirmed_at=NOW() WHERE id=$2 RETURNING id,code,is_confirmed,confirmed_by,confirmed_at', [req.erpUser.id, req.params.id]);
    if (!row) return res.status(404).json({ error: 'Payroll rate rule not found.' });
    await logAudit(db, { actor: req.erpUser, req, moduleCode: MODULE, recordType: 'payroll_rate_rule', recordId: String(row.id), action: 'confirm', newValues: row });
    res.json(row);
  } catch (e) { next(e); }
});

router.get('/profiles', requireModulePermission(MODULE, 'view'), async (req, res, next) => {
  try {
    const ownOnly = req.permissionScope === 'own';
    const rows = await db.all(`SELECT p.*,u.full_name,u.email,u.department_id,d.name AS department_name FROM erp_payroll_profiles p JOIN erp_users u ON u.id=p.user_id LEFT JOIN erp_departments d ON d.id=u.department_id WHERE p.is_active=TRUE AND ($1='all' OR ($1='own' AND p.user_id=$2) OR ($1='department' AND u.department_id=$3)) ORDER BY u.full_name`, [req.permissionScope||'own', req.erpUser.id,req.erpUser.department_id||0]);
    res.json(rows.map(safeProfile));
  } catch (e) { next(e); }
});

router.post('/profiles', async (req, res, next) => {
  try {
    const b = req.body || {};
    if(!['all','department'].includes(req.permissionScope||'own'))return res.status(403).json({error:'Payroll profiles can only be managed by an authorized Finance scope.'});
    const existingProfile=await db.get('SELECT id FROM erp_payroll_profiles WHERE user_id=$1',[b.user_id||0]);
    const neededAction=existingProfile?'edit':'create';
    if(!req.permissions?.[MODULE]?.actions?.includes(neededAction))return res.status(403).json({error:`Missing ${neededAction} permission for payroll profiles.`});
    if (!b.user_id || !Number.isFinite(Number(b.basic_salary)) || Number(b.basic_salary) < 0) return res.status(400).json({ error: 'Employee and valid basic salary are required.' });
    const user = await db.get("SELECT id FROM erp_users WHERE id=$1 AND status='active'", [b.user_id]);
    if (!user) return res.status(404).json({ error: 'Active employee not found.' });
    if(req.permissionScope==='department'){const target=await db.get('SELECT department_id FROM erp_users WHERE id=$1',[b.user_id]);if(Number(target?.department_id)!==Number(req.erpUser.department_id))return res.status(403).json({error:'Employee is outside your department scope.'});}
    const row = await db.get(`INSERT INTO erp_payroll_profiles (user_id,employment_type,basic_salary,allowances,voluntary_deductions,bank_name,bank_account_enc,kra_pin_enc,nssf_number_enc,shif_number_enc,payment_method,created_by,updated_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$12)
      ON CONFLICT(user_id) DO UPDATE SET employment_type=EXCLUDED.employment_type,basic_salary=EXCLUDED.basic_salary,allowances=EXCLUDED.allowances,voluntary_deductions=EXCLUDED.voluntary_deductions,bank_name=EXCLUDED.bank_name,bank_account_enc=EXCLUDED.bank_account_enc,kra_pin_enc=EXCLUDED.kra_pin_enc,nssf_number_enc=EXCLUDED.nssf_number_enc,shif_number_enc=EXCLUDED.shif_number_enc,payment_method=EXCLUDED.payment_method,updated_by=EXCLUDED.updated_by,updated_at=NOW()
      RETURNING id,user_id,employment_type,basic_salary,allowances,bank_name,payment_method,is_active`, [b.user_id,b.employment_type || 'employee',b.basic_salary,JSON.stringify(Array.isArray(b.allowances)?b.allowances:[]),JSON.stringify(Array.isArray(b.voluntary_deductions)?b.voluntary_deductions:[]),String(b.bank_name||''),b.bank_account?encryptText(b.bank_account):'',b.kra_pin?encryptText(b.kra_pin):'',b.nssf_number?encryptText(b.nssf_number):'',b.shif_number?encryptText(b.shif_number):'',b.payment_method||'bank_transfer',req.erpUser.id]);
    await logAudit(db, { actor: req.erpUser, req, moduleCode: MODULE, recordType: 'payroll_profile', recordId: String(row.id), action: 'create', newValues: { user_id: row.user_id, basic_salary: row.basic_salary } });
    res.status(201).json(row);
  } catch (e) { next(e); }
});

router.get('/employees', requireModulePermission(MODULE, 'create'), async (_req, res, next) => {
  try { res.json(await db.all("SELECT id,full_name,email,department_id FROM erp_users WHERE status='active' AND ($1='all' OR ($1='department' AND department_id=$2)) ORDER BY full_name", [_req.permissionScope||'own',_req.erpUser.department_id||0])); }
  catch (e) { next(e); }
});

router.get('/runs', requireModulePermission(MODULE, 'view'), async (req, res, next) => {
  try {
    const scope=req.permissionScope||'own';
    const runs = await db.all(`SELECT r.id,r.run_number,r.period_start,r.period_end,r.currency,r.status,r.approval_request_id,r.prepared_by,r.created_at,r.updated_at,
      CASE WHEN $1='all' THEN r.total_gross ELSE NULL END AS total_gross,CASE WHEN $1='all' THEN r.total_net ELSE NULL END AS total_net,
      u.full_name AS preparer_name,(SELECT COUNT(*)::int FROM erp_payroll_items i WHERE i.run_id=r.id AND ($1='all' OR ($1='own' AND i.user_id=$2) OR ($1='department' AND i.department_id=$3))) AS employee_count
      FROM erp_payroll_runs r JOIN erp_users u ON u.id=r.prepared_by
      WHERE ($1='all' OR ($1='own' AND r.status IN ('paid','closed') AND EXISTS (SELECT 1 FROM erp_payroll_items i WHERE i.run_id=r.id AND i.user_id=$2)) OR ($1='department' AND EXISTS (SELECT 1 FROM erp_payroll_items i WHERE i.run_id=r.id AND i.department_id=$3))) ORDER BY r.period_start DESC LIMIT 36`, [scope,req.erpUser.id,req.erpUser.department_id||0]);
    const summary = scope==='all' ? await db.get(`SELECT COUNT(*) FILTER(WHERE status IN ('draft','calculated'))::int AS editable, COUNT(*) FILTER(WHERE status='submitted')::int AS pending_approval, COUNT(*) FILTER(WHERE status='paid')::int AS paid FROM erp_payroll_runs`) : null;
    res.json({ runs, summary });
  } catch (e) { next(e); }
});

router.post('/runs', requireModulePermission(MODULE, 'create'), async (req, res, next) => {
  try {
    const { period_start: start, period_end: end, employee_ids: employeeIds } = req.body || {};
    if(!['all','department'].includes(req.permissionScope||'own'))return res.status(403).json({error:'Payroll runs require Finance department or organization-wide scope.'});
    if (!/^\d{4}-\d{2}-\d{2}$/.test(start || '') || !/^\d{4}-\d{2}-\d{2}$/.test(end || '') || start.slice(0,7)!==end.slice(0,7) || end < start || !Array.isArray(employeeIds) || !employeeIds.length) return res.status(400).json({ error: 'A single monthly period and at least one employee are required.' });
    const existing = await db.get('SELECT id FROM erp_payroll_runs WHERE period_start=$1::date AND period_end=$2::date', [start,end]);
    if (existing) return res.status(409).json({ error: 'A payroll run already exists for that period.' });
    const ids = [...new Set(employeeIds.map(Number).filter(Number.isInteger))];
    const profiles = await db.all(`SELECT p.user_id FROM erp_payroll_profiles p JOIN erp_users u ON u.id=p.user_id WHERE p.user_id=ANY($1::bigint[]) AND p.is_active=TRUE AND u.status='active'`, [ids]);
    if (profiles.length !== ids.length) return res.status(422).json({ error: 'Every selected employee needs an active payroll profile before a run can be created.' });
    if(req.permissionScope==='department'){const outside=await db.get('SELECT COUNT(*)::int AS count FROM erp_users WHERE id=ANY($1::bigint[]) AND department_id IS DISTINCT FROM $2',[ids,req.erpUser.department_id]);if(outside.count)return res.status(403).json({error:'Selected employee is outside your department scope.'});}
    const num = `PR-${start.slice(0,4)}${start.slice(5,7)}-${Date.now().toString().slice(-6)}`;
    const run = await db.withTransaction(async (client) => {
      const r = (await client.query(`INSERT INTO erp_payroll_runs(run_number,period_start,period_end,prepared_by) VALUES($1,$2::date,$3::date,$4) RETURNING *`,[num,start,end,req.erpUser.id])).rows[0];
      for (const id of ids) await client.query('INSERT INTO erp_payroll_items(run_id,user_id,department_id) SELECT $1,id,department_id FROM erp_users WHERE id=$2',[r.id,id]);
      return r;
    });
    await logAudit(db, { actor:req.erpUser, req, moduleCode:MODULE, recordType:'payroll_run', recordId:String(run.id), recordNumber:run.run_number, action:'create', newValues:{ period_start:start,period_end:end,employee_count:ids.length } });
    res.status(201).json(run);
  } catch(e) { next(e); }
});

router.get('/runs/:id', requireModulePermission(MODULE, 'view'), async (req, res, next) => {
  try {
    const scope=req.permissionScope||'own';
    const own = scope === 'own';
    const run = await db.get('SELECT * FROM erp_payroll_runs WHERE id=$1', [req.params.id]);
    if (!run) return res.status(404).json({ error:'Payroll run not found.' });
    if (own && !['paid','closed'].includes(run.status)) return res.status(403).json({ error:'Payslip not available before payment.' });
    const items = await db.all(`SELECT i.*,u.full_name,u.email,d.name AS department_name FROM erp_payroll_items i JOIN erp_users u ON u.id=i.user_id LEFT JOIN erp_departments d ON d.id=u.department_id WHERE i.run_id=$1 AND ($2='all' OR ($2='own' AND i.user_id=$3) OR ($2='department' AND i.department_id=$4)) ORDER BY u.full_name`,[run.id,scope,req.erpUser.id,req.erpUser.department_id||0]);
    if ((own || scope==='department') && !items.length) return res.status(403).json({ error:'Payroll record is outside your authorized scope.' });
    const safeRun=scope==='all'?run:{...run,total_gross:null,total_deductions:null,total_employer_cost:null,total_net:null};
    res.json({run:safeRun,items});
  } catch(e) { next(e); }
});

router.post('/runs/:id/calculate', requireModulePermission(MODULE, 'edit'), async (req,res,next) => {
  try {
    const run = await db.get("SELECT * FROM erp_payroll_runs WHERE id=$1 AND status IN ('draft','returned')",[req.params.id]);
    if (!run) return res.status(409).json({ error:'Only draft or returned payroll runs can be calculated.' });
    if (!(await runInScope(run.id, req))) return res.status(403).json({error:'Payroll run is outside your authorized scope.'});
    const rates = await activeRates(run.period_start);
    const required = ['KE_PAYE','KE_NSSF_EMPLOYEE','KE_NSSF_EMPLOYER','KE_SHIF','KE_AHL_EMPLOYEE','KE_AHL_EMPLOYER'];
    const unconfirmed = required.filter((code)=>!rates[code]?.is_confirmed);
    if (unconfirmed.length) return res.status(422).json({ error:`Payroll blocked. Finance must confirm effective statutory rules: ${unconfirmed.join(', ')}.`, pendingConfirmation:unconfirmed });
    const rows = await db.all(`SELECT i.user_id,i.department_id,p.basic_salary,p.allowances,p.voluntary_deductions,u.full_name FROM erp_payroll_items i JOIN erp_payroll_profiles p ON p.user_id=i.user_id AND p.is_active=TRUE JOIN erp_users u ON u.id=i.user_id WHERE i.run_id=$1`,[run.id]);
    const results=calculateRun(rows,rates);
    await db.withTransaction(async (client)=>{
      for(const item of results) await client.query(`UPDATE erp_payroll_items SET gross_pay=$1,deductions=$2,total_deductions=$3,employer_contributions=$4,employer_cost=$5,net_pay=$6 WHERE run_id=$7 AND user_id=$8`,[item.gross,JSON.stringify(item.deductions),item.totalDeductions,JSON.stringify(item.employerContributions),item.employerCost,item.net,run.id,item.profile.user_id]);
      await client.query(`UPDATE erp_payroll_runs SET status='calculated',total_gross=$1,total_deductions=$2,total_employer_cost=$3,total_net=$4,updated_at=NOW() WHERE id=$5`,[money(results.reduce((s,x)=>s+x.gross,0)),money(results.reduce((s,x)=>s+x.totalDeductions,0)),money(results.reduce((s,x)=>s+x.employerCost,0)),money(results.reduce((s,x)=>s+x.net,0)),run.id]);
    });
    await logAudit(db,{actor:req.erpUser,req,moduleCode:MODULE,recordType:'payroll_run',recordId:String(run.id),recordNumber:run.run_number,action:'calculate'});
    res.json(await db.get('SELECT * FROM erp_payroll_runs WHERE id=$1',[run.id]));
  } catch(e){next(e);}
});

router.post('/runs/:id/items/:itemId/adjust', requireModulePermission(MODULE,'edit'), async(req,res,next)=>{
  try{
    const {type,label,amount,reason}=req.body||{};const value=Number(amount);
    if(!['earning','deduction'].includes(type)||!String(label||'').trim()||!String(reason||'').trim()||!Number.isFinite(value)||value<=0)return res.status(400).json({error:'Adjustment type, label, positive amount and reason are required.'});
    const result=await db.withTransaction(async(client)=>{
      const run=(await client.query("SELECT * FROM erp_payroll_runs WHERE id=$1 AND status='calculated' FOR UPDATE",[req.params.id])).rows[0];if(!run){const e=new Error('Only calculated payroll runs can be adjusted.');e.status=409;throw e;}
      if (!(await runInScope(run.id, req, {get: async (sql, params) => (await client.query(sql, params)).rows[0]}))) {const e=new Error('Payroll run is outside your authorized scope.');e.status=403;throw e;}
      const item=(await client.query('SELECT * FROM erp_payroll_items WHERE id=$1 AND run_id=$2 FOR UPDATE',[req.params.itemId,run.id])).rows[0];if(!item){const e=new Error('Payroll employee row not found.');e.status=404;throw e;}
      const adjustment={type,label:String(label).trim(),amount:money(value),reason:String(reason).trim(),actor_id:req.erpUser.id,created_at:new Date().toISOString()};
      const adjustments=[...(item.adjustments||[]),adjustment];const deductions=[...(item.deductions||[])];let gross=Number(item.gross_pay),totalDeductions=Number(item.total_deductions);
      if(type==='earning')gross=money(gross+value);else{deductions.push({code:'MANUAL',label:adjustment.label,amount:money(value)});totalDeductions=money(totalDeductions+value);}
      const contrib=(item.employer_contributions||[]).reduce((s,x)=>s+Number(x.amount||0),0);const net=money(Math.max(0,gross-totalDeductions));const employerCost=money(gross+contrib);
      const updated=(await client.query('UPDATE erp_payroll_items SET gross_pay=$1,deductions=$2,total_deductions=$3,net_pay=$4,employer_cost=$5,adjustments=$6,adjustment_reason=$7 WHERE id=$8 RETURNING *',[gross,JSON.stringify(deductions),totalDeductions,net,employerCost,JSON.stringify(adjustments),adjustment.reason,item.id])).rows[0];
      await client.query(`UPDATE erp_payroll_runs SET total_gross=(SELECT COALESCE(SUM(gross_pay),0) FROM erp_payroll_items WHERE run_id=$1),total_deductions=(SELECT COALESCE(SUM(total_deductions),0) FROM erp_payroll_items WHERE run_id=$1),total_employer_cost=(SELECT COALESCE(SUM(employer_cost),0) FROM erp_payroll_items WHERE run_id=$1),total_net=(SELECT COALESCE(SUM(net_pay),0) FROM erp_payroll_items WHERE run_id=$1),updated_at=NOW() WHERE id=$1`,[run.id]);
      return {run,item:updated,previous:{gross_pay:item.gross_pay,total_deductions:item.total_deductions,net_pay:item.net_pay}};
    });
    await logAudit(db,{actor:req.erpUser,req,moduleCode:MODULE,recordType:'payroll_item',recordId:String(result.item.id),recordNumber:result.run.run_number,action:'adjust',reason:String(reason).trim(),previousValues:result.previous,newValues:{gross_pay:result.item.gross_pay,total_deductions:result.item.total_deductions,net_pay:result.item.net_pay,type,label,amount:value,reason}});
    res.json(result.item);
  }catch(e){if(e.status)return res.status(e.status).json({error:e.message});next(e);}
});

router.post('/runs/:id/submit', requireModulePermission(MODULE, 'submit'), async (req,res,next)=>{
  try {
    const run=await db.get("SELECT * FROM erp_payroll_runs WHERE id=$1 AND status='calculated'",[req.params.id]);
    if(!run) return res.status(409).json({error:'Only calculated runs can be submitted.'});
    if (!(await runInScope(run.id, req))) return res.status(403).json({error:'Payroll run is outside your authorized scope.'});
    const approval=await submitForApproval({documentType:'payroll_run',documentId:run.id,documentNumber:run.run_number,moduleCode:MODULE,title:`Payroll ${run.period_start} – ${run.period_end}`,requester:req.erpUser,amount:run.total_net,currency:run.currency,req});
    const updated=await db.get("UPDATE erp_payroll_runs SET status='submitted',approval_request_id=$1,updated_at=NOW() WHERE id=$2 RETURNING *",[approval.id,run.id]);
    await logAudit(db,{actor:req.erpUser,req,moduleCode:MODULE,recordType:'payroll_run',recordId:String(run.id),recordNumber:run.run_number,action:'submit',relatedApprovalId:approval.id});
    await notifyUser(db,{userId:req.erpUser.id,eventType:'payroll_submitted',moduleCode:MODULE,title:`Payroll ${run.run_number} submitted`,message:'The payroll run was sent to its assigned approval workflow.',recordType:'payroll_run',recordId:run.id,actionUrl:`/erp/payroll`});
    res.json({run:updated,approvalRequest:approval});
  }catch(e){if(e.status)return res.status(e.status).json({error:e.message});next(e);}
});

router.post('/runs/:id/paid', requireModulePermission(MODULE, 'edit'), async (req,res,next)=>{
  try {
    if(req.permissionScope!=='all')return res.status(403).json({error:'Recording a payroll batch payment requires organization-wide Finance scope.'});
    const run=await db.get("SELECT * FROM erp_payroll_runs WHERE id=$1 AND status='approved'",[req.params.id]);
    if(!run) return res.status(409).json({error:'Only approved payroll runs can be marked paid.'});
    if(Number(run.prepared_by)===Number(req.erpUser.id)) return res.status(403).json({error:'The preparer cannot execute payroll payment.'});
    const paid=await db.withTransaction(async(client)=>{
      const voucher=(await client.query(`INSERT INTO erp_payments(pay_number,payment_type,payee_type,payee_name,source_type,source_id,source_number,amount,currency,payment_method,requester_user_id,paid_by,paid_at,justification,status)
        VALUES($1,'payroll_batch','staff',$2,'payroll_run',$3,$1,$4,$5,'bank_transfer',$6,$6,NOW(),'Approved payroll batch','paid') RETURNING id`,[run.run_number,`Payroll ${run.period_start}`,run.id,run.total_net,run.currency,req.erpUser.id])).rows[0];
      return (await client.query("UPDATE erp_payroll_runs SET status='paid',payment_id=$1,paid_by=$2,paid_at=NOW(),updated_at=NOW() WHERE id=$3 RETURNING *",[voucher.id,req.erpUser.id,run.id])).rows[0];
    });
    await logAudit(db,{actor:req.erpUser,req,moduleCode:MODULE,recordType:'payroll_run',recordId:String(run.id),recordNumber:run.run_number,action:'paid',newValues:{payment_id:paid.payment_id}});
    const recipients=await db.all('SELECT user_id FROM erp_payroll_items WHERE run_id=$1',[run.id]);
    for(const recipient of recipients) await notifyUser(db,{userId:recipient.user_id,eventType:'payroll_paid',moduleCode:MODULE,title:'Payslip available',message:`Your payslip for ${run.period_start} to ${run.period_end} is available in Payroll.`,recordType:'payroll_run',recordId:run.id,actionUrl:'/erp/payroll'});
    res.json(paid);
  }catch(e){next(e);}
});

router.post('/runs/:id/close', requireModulePermission(MODULE, 'administer'), async(req,res,next)=>{
  try{const row=await db.get("SELECT * FROM erp_payroll_runs WHERE id=$1 AND status='paid'",[req.params.id]);if(!row)return res.status(409).json({error:'Only paid runs can be closed.'});if(!(await runInScope(row.id,req)))return res.status(403).json({error:'Payroll run is outside your authorized scope.'});const closed=await db.get("UPDATE erp_payroll_runs SET status='closed',updated_at=NOW() WHERE id=$1 RETURNING *",[row.id]);await logAudit(db,{actor:req.erpUser,req,moduleCode:MODULE,recordType:'payroll_run',recordId:String(row.id),recordNumber:row.run_number,action:'close'});res.json(closed);}catch(e){next(e);}
});

router.get('/runs/:id/bank-file', requireModulePermission(MODULE,'export'), async(req,res,next)=>{
  try{if(!['all','department'].includes(req.permissionScope))return res.status(403).json({error:'Bank files are not available with own-payslip scope.'});const run=await db.get("SELECT * FROM erp_payroll_runs WHERE id=$1 AND status IN ('approved','paid','closed')",[req.params.id]);if(!run)return res.status(404).json({error:'Approved payroll run not found.'});const rows=await db.all(`SELECT u.full_name,p.bank_account_enc,p.payment_method,i.net_pay FROM erp_payroll_items i JOIN erp_payroll_profiles p ON p.user_id=i.user_id JOIN erp_users u ON u.id=i.user_id WHERE i.run_id=$1 AND ($2='all' OR i.department_id=$3)`,[run.id,req.permissionScope,req.erpUser.department_id||0]);const csv=['employee,account,payment_method,amount',...rows.map(x=>`"${x.full_name.replaceAll('"','""')}","${(decryptText(x.bank_account_enc)||'').replaceAll('"','""')}",${x.payment_method},${x.net_pay}`)].join('\r\n');await logAudit(db,{actor:req.erpUser,req,moduleCode:MODULE,recordType:'payroll_run',recordId:String(run.id),recordNumber:run.run_number,action:'export_bank_file'});res.setHeader('Content-Type','text/csv');res.setHeader('Content-Disposition',`attachment; filename="${run.run_number}-bank-file.csv"`);res.send(csv);}catch(e){next(e);}
});

router.get('/runs/:id/payslips/:userId.pdf', requireModulePermission(MODULE,'view'), async(req,res,next)=>{
  try{const scope=req.permissionScope||'own';if(scope==='own'&&Number(req.params.userId)!==Number(req.erpUser.id))return res.status(403).json({error:'Payslip access is restricted to your own record.'});const row=await db.get(`SELECT r.run_number,r.period_start,r.period_end,i.*,u.full_name,u.staff_number FROM erp_payroll_items i JOIN erp_payroll_runs r ON r.id=i.run_id JOIN erp_users u ON u.id=i.user_id WHERE r.id=$1 AND i.user_id=$2 AND ($3='all' OR ($3='own' AND i.user_id=$4) OR ($3='department' AND i.department_id=$5)) AND r.status IN ('paid','closed')`,[req.params.id,req.params.userId,scope,req.erpUser.id,req.erpUser.department_id||0]);if(!row)return res.status(404).json({error:'Paid payslip not found within your authorized scope.'});await logAudit(db,{actor:req.erpUser,req,moduleCode:MODULE,recordType:'payslip',recordId:`${row.run_number}:${row.user_id}`,recordNumber:row.run_number,action:'access'});res.setHeader('Content-Type','application/pdf');res.setHeader('Content-Disposition',`attachment; filename="payslip-${row.run_number}.pdf"`);const pdf=new PDFDocument({margin:48});pdf.pipe(res);pdf.fontSize(15).text('CGP ERP · Payslip');pdf.moveDown().fontSize(11).text(`Employee: ${row.full_name}`).text(`Staff number: ${row.staff_number||'—'}`).text(`Period: ${row.period_start} to ${row.period_end}`).moveDown().text(`Gross pay: KES ${Number(row.gross_pay).toLocaleString()}`);for(const d of row.deductions||[])pdf.text(`${d.label}: KES ${Number(d.amount).toLocaleString()}`);pdf.moveDown().text(`Net pay: KES ${Number(row.net_pay).toLocaleString()}`);pdf.end();}catch(e){next(e);}
});

module.exports=router;
