'use strict';
const express=require('express');
const db=require('../../db');
const {requireErpAuth,requireModulePermission}=require('../../middleware/erpAuth');
const {nextDocumentNumber}=require('../../services/numberingService');
const {logAudit}=require('../../services/auditService');
const {summarizeCashTransactions}=require('../../services/incomeExpenseMath');
const router=express.Router();
const MODULE='m12_income_expenses';
router.use(requireErpAuth());

function scopeSql(req, alias, args) {
  const scope=req.permissionScope||'own';
  if(scope==='all') return 'TRUE';
  if(scope==='project'){args.push(req.erpUser.id);return `(${alias}.project_id IN (SELECT id FROM erp_projects WHERE project_lead_user_id=$${args.length}) OR ${alias}.grant_id IN (SELECT grant_id FROM erp_projects WHERE project_lead_user_id=$${args.length}))`;}
  if(scope==='department'){args.push(req.erpUser.department_id||0);return `(${alias}.department_id=$${args.length})`;}
  args.push(req.erpUser.id);return `(${alias}.owner_user_id=$${args.length})`;
}
function dateFilters(req, alias, args) {
  let sql='TRUE';
  if(req.query.from){args.push(req.query.from);sql+=` AND ${alias}.date >= $${args.length}::date`;}
  if(req.query.to){args.push(req.query.to);sql+=` AND ${alias}.date <= $${args.length}::date`;}
  if(req.query.project_id){args.push(Number(req.query.project_id));sql+=` AND ${alias}.project_id=$${args.length}`;}
  if(req.query.grant_id){args.push(Number(req.query.grant_id));sql+=` AND ${alias}.grant_id=$${args.length}`;}
  if(req.query.funder_id){args.push(Number(req.query.funder_id));sql+=` AND ${alias}.grant_id IN (SELECT id FROM erp_grants WHERE donor_id=$${args.length})`;}
  if(req.query.budget_line_id){args.push(Number(req.query.budget_line_id));sql+=` AND ${alias}.budget_line_id=$${args.length}`;}
  if(req.query.department_id){args.push(Number(req.query.department_id));sql+=` AND ${alias}.department_id=$${args.length}`;}
  if(req.query.category){args.push(req.query.category);sql+=` AND ${alias}.category=$${args.length}`;}
  return sql;
}
async function incomeInScope(row, req) {
  if (req.permissionScope === 'all') return true;
  if (req.permissionScope === 'own') return Number(row.created_by) === Number(req.erpUser.id);
  if (req.permissionScope === 'department') return Number(row.department_id) === Number(req.erpUser.department_id);
  if (req.permissionScope === 'project') {
    if (row.project_id) {
      const project = await db.get('SELECT 1 FROM erp_projects WHERE id=$1 AND project_lead_user_id=$2', [row.project_id, req.erpUser.id]);
      if (project) return true;
    }
    if (row.grant_id) return !!(await db.get('SELECT 1 FROM erp_projects WHERE grant_id=$1 AND project_lead_user_id=$2', [row.grant_id, req.erpUser.id]));
  }
  return false;
}

router.get('/',requireModulePermission(MODULE,'view'),async(req,res,next)=>{
  try{
    const args=[];
    const scope=scopeSql(req,'x',args);
    const filters=dateFilters(req,'x',args);
    const income=await db.all(`WITH inc AS (
      SELECT 'grant:'||t.id::text AS id,'Grant receipt' AS category,COALESCE(g.title,'Grant income') AS description,t.actual_receipt_date::date AS date,t.actual_amount::numeric AS amount,t.currency,
        CASE WHEN t.currency='KES' THEN t.actual_amount ELSE t.actual_amount*fx.rate END::numeric AS converted_amount,
        NULL::bigint AS project_id,g.department_id,NULL::bigint AS owner_user_id,g.id AS grant_id,NULL::bigint AS budget_line_id,COALESCE(t.reference_number,'') AS reference,'received' AS status
      FROM erp_grant_tranches t JOIN erp_grants g ON g.id=t.grant_id LEFT JOIN LATERAL (SELECT rate FROM erp_exchange_rates e WHERE e.from_currency=t.currency AND e.to_currency='KES' AND e.effective_from<=t.actual_receipt_date AND (e.effective_to IS NULL OR e.effective_to>=t.actual_receipt_date) ORDER BY e.effective_from DESC LIMIT 1) fx ON TRUE WHERE t.actual_amount>0 AND t.actual_receipt_date IS NOT NULL
      UNION ALL
      SELECT 'manual:'||ie.id::text,ie.source,COALESCE(ie.description,ie.source),ie.received_date,ie.amount,ie.currency,COALESCE(ie.converted_amount,CASE WHEN ie.currency='KES' THEN ie.amount ELSE ie.amount*fx.rate END)::numeric,
        ie.project_id,ie.department_id,ie.created_by,ie.grant_id,NULL::bigint AS budget_line_id,ie.reference,ie.status FROM erp_income_entries ie LEFT JOIN LATERAL (SELECT rate FROM erp_exchange_rates e WHERE e.from_currency=ie.currency AND e.to_currency='KES' AND e.effective_from<=ie.received_date AND (e.effective_to IS NULL OR e.effective_to>=ie.received_date) ORDER BY e.effective_from DESC LIMIT 1) fx ON TRUE WHERE ie.status='received'
    ) SELECT x.*,pr.project_code,g.grant_code,d.name AS department_name FROM inc x LEFT JOIN erp_projects pr ON pr.id=x.project_id LEFT JOIN erp_grants g ON g.id=x.grant_id LEFT JOIN erp_departments d ON d.id=x.department_id WHERE ${scope} AND ${filters} AND ($${args.length+1}::text IS NULL OR x.status=$${args.length+1}) ORDER BY x.date DESC`,[...args,req.query.status||null]);
    const entryArgs=[];const entryScope=scopeSql(req,'ie',entryArgs);const entryFilter=dateFilters(req,'ie',entryArgs);
    const incomeEntries=await db.all(`SELECT ie.id,ie.income_number,ie.source,ie.description,ie.received_date,ie.amount,ie.currency,ie.status,ie.reference,ie.project_id,ie.grant_id,ie.department_id FROM (SELECT ie0.*,ie0.created_by AS owner_user_id,ie0.received_date AS date,ie0.source AS category,NULL::bigint AS budget_line_id FROM erp_income_entries ie0) ie WHERE ${entryScope} AND ${entryFilter} AND ie.status<>'received' AND ($${entryArgs.length+1}::text IS NULL OR ie.status=$${entryArgs.length+1}) ORDER BY ie.date DESC`,[...entryArgs,req.query.status||null]);
    const expenseArgs=[];const expenseScope=scopeSql(req,'x',expenseArgs);const expenseFilters=dateFilters(req,'x',expenseArgs);
    const expenses=await db.all(`WITH exp AS (
      SELECT 'payment:'||p.id::text AS id,p.payment_type AS category,p.payee_name AS description,COALESCE(p.paid_at::date,p.requested_date) AS date,p.amount::numeric AS amount,p.currency,CASE WHEN p.currency='KES' THEN p.amount ELSE p.amount*fx.rate END::numeric AS converted_amount,p.project_id,p.department_id,p.requester_user_id AS owner_user_id,p.grant_id,p.budget_line_id,p.pay_number AS reference,p.status
      FROM erp_payments p LEFT JOIN LATERAL (SELECT rate FROM erp_exchange_rates e WHERE e.from_currency=p.currency AND e.to_currency='KES' AND e.effective_from<=COALESCE(p.paid_at::date,p.requested_date) AND (e.effective_to IS NULL OR e.effective_to>=COALESCE(p.paid_at::date,p.requested_date)) ORDER BY e.effective_from DESC LIMIT 1) fx ON TRUE WHERE p.status IN ('paid','reconciled') AND p.payment_type<>'payroll_batch'
      UNION ALL
      SELECT 'petty:'||pc.id::text,'petty_cash',pc.description,pc.txn_date,pc.amount,pc.currency,CASE WHEN pc.currency='KES' THEN pc.amount ELSE pc.amount*fx.rate END::numeric,pc.project_id,pr.department_id,pc.recorded_by,NULL,NULL::bigint,pc.receipt_ref,'paid'
      FROM erp_petty_cash_txns pc LEFT JOIN erp_projects pr ON pr.id=pc.project_id LEFT JOIN LATERAL (SELECT rate FROM erp_exchange_rates e WHERE e.from_currency=pc.currency AND e.to_currency='KES' AND e.effective_from<=pc.txn_date AND (e.effective_to IS NULL OR e.effective_to>=pc.txn_date) ORDER BY e.effective_from DESC LIMIT 1) fx ON TRUE WHERE pc.txn_type='expense'
      UNION ALL
      SELECT 'payroll:'||r.id::text,'payroll',r.run_number,COALESCE(r.paid_at::date,r.period_end),r.total_net,r.currency,CASE WHEN r.currency='KES' THEN r.total_net ELSE r.total_net*fx.rate END::numeric,NULL::bigint,u.department_id,r.prepared_by,NULL,NULL::bigint,r.run_number,r.status
      FROM erp_payroll_runs r JOIN erp_users u ON u.id=r.prepared_by LEFT JOIN LATERAL (SELECT rate FROM erp_exchange_rates e WHERE e.from_currency=r.currency AND e.to_currency='KES' AND e.effective_from<=COALESCE(r.paid_at::date,r.period_end) AND (e.effective_to IS NULL OR e.effective_to>=COALESCE(r.paid_at::date,r.period_end)) ORDER BY e.effective_from DESC LIMIT 1) fx ON TRUE WHERE r.status IN ('paid','closed')
    ) SELECT x.*,pr.project_code,g.grant_code,d.name AS department_name FROM exp x LEFT JOIN erp_projects pr ON pr.id=x.project_id LEFT JOIN erp_grants g ON g.id=x.grant_id LEFT JOIN erp_departments d ON d.id=x.department_id WHERE ${expenseScope} AND ${expenseFilters} AND ($${expenseArgs.length+1}::text IS NULL OR x.status=$${expenseArgs.length+1}) ORDER BY x.date DESC`,[...expenseArgs,req.query.status||null]);
    const budgetArgs=[];let budgetScope='TRUE';if(req.permissionScope==='project'){budgetArgs.push(req.erpUser.id);budgetScope=`p.project_lead_user_id=$${budgetArgs.length}`;}else if(req.permissionScope==='department'){budgetArgs.push(req.erpUser.department_id||0);budgetScope=`p.department_id=$${budgetArgs.length}`;}else if(req.permissionScope==='own')budgetScope='FALSE';
    const grants=await db.all(`SELECT b.id AS budget_line_id,b.project_id,b.grant_id,b.cost_category AS category,b.currency,b.approved_amount::numeric AS budget,COALESCE((SELECT SUM(pay.amount) FROM erp_payments pay WHERE pay.budget_line_id=b.id AND pay.currency=b.currency AND pay.status IN ('paid','reconciled') AND ($${budgetArgs.length+1}::date IS NULL OR COALESCE(pay.paid_at::date,pay.requested_date)>=$${budgetArgs.length+1}::date) AND ($${budgetArgs.length+2}::date IS NULL OR COALESCE(pay.paid_at::date,pay.requested_date)<=$${budgetArgs.length+2}::date)),0)::numeric AS actual,p.project_code,g.grant_code FROM erp_budget_lines b JOIN erp_projects p ON p.id=b.project_id JOIN erp_grants g ON g.id=b.grant_id WHERE ${budgetScope} AND ($${budgetArgs.length+3}::bigint IS NULL OR b.project_id=$${budgetArgs.length+3}) AND ($${budgetArgs.length+4}::text IS NULL OR b.cost_category=$${budgetArgs.length+4}) AND ($${budgetArgs.length+5}::bigint IS NULL OR b.grant_id=$${budgetArgs.length+5}) AND ($${budgetArgs.length+6}::bigint IS NULL OR b.id=$${budgetArgs.length+6}) AND ($${budgetArgs.length+7}::bigint IS NULL OR g.donor_id=$${budgetArgs.length+7})`,[...budgetArgs,req.query.from||null,req.query.to||null,req.query.project_id?Number(req.query.project_id):null,req.query.category||null,req.query.grant_id?Number(req.query.grant_id):null,req.query.budget_line_id?Number(req.query.budget_line_id):null,req.query.funder_id?Number(req.query.funder_id):null]);
    const committedArgs=[];const committedScope=scopeSql(req,'c',committedArgs);const committedFilters=dateFilters(req,'c',committedArgs);
    const committedItems=await db.all(`WITH c AS (
      SELECT p.amount,p.currency,p.project_id,p.grant_id,p.department_id,p.requester_user_id AS owner_user_id,p.requested_date AS date,p.payment_type AS category,p.status FROM erp_payments p WHERE p.status IN ('approved','scheduled','processing')
      UNION ALL
      SELECT r.total_net,r.currency,NULL::bigint,u.department_id,NULL::bigint,r.prepared_by,r.period_end,'payroll',r.status FROM erp_payroll_runs r JOIN erp_users u ON u.id=r.prepared_by WHERE r.status='approved'
      UNION ALL
      SELECT GREATEST(0,inv.net_payable-inv.amount_paid-COALESCE((SELECT SUM(pay.amount) FROM erp_payments pay WHERE pay.invoice_id=inv.id AND pay.status IN ('approved','scheduled','processing')),0)),inv.currency,inv.project_id,inv.grant_id,inv.department_id,inv.created_by,inv.due_date,'invoice',inv.status FROM erp_invoices inv WHERE inv.status IN ('approved','scheduled','partially_paid') AND inv.net_payable>inv.amount_paid
      UNION ALL
      SELECT GREATEST(0,po.total_amount-COALESCE(SUM(inv.net_payable),0)),po.currency,po.project_id,po.grant_id,po.department_id,pr.requester_user_id,po.issued_at::date,'procurement',po.status FROM erp_purchase_orders po JOIN erp_purchase_requisitions pr ON pr.id=po.pr_id LEFT JOIN erp_invoices inv ON inv.po_id=po.id AND inv.status NOT IN ('rejected','returned','cancelled') WHERE po.status IN ('issued','partially_delivered','delivered','invoiced') GROUP BY po.id,pr.requester_user_id HAVING po.total_amount>COALESCE(SUM(inv.net_payable),0)
    ) SELECT c.* FROM c WHERE ${committedScope} AND ${committedFilters} AND ($${committedArgs.length+1}::text IS NULL OR c.status=$${committedArgs.length+1}) ORDER BY c.date DESC`,[...committedArgs,req.query.status||null]);
    const summary=summarizeCashTransactions(income,expenses);
    const budget=grants.filter(x=>x.currency==='KES').reduce((s,x)=>s+Number(x.budget||0),0);
    const budgetActual=grants.filter(x=>x.currency==='KES').reduce((s,x)=>s+Number(x.actual||0),0);
    let cumulative=0;const monthly=summary.monthly.map(x=>{cumulative+=Number(x.income)-Number(x.expenses);return {...x,cumulativeNet:cumulative};});
    const projectBreakdown=Object.values(expenses.reduce((acc,x)=>{const key=`${x.project_code||'Unassigned'}|${x.grant_code||'Unassigned'}`;acc[key]||={project:x.project_code||'Unassigned',grant:x.grant_code||'Unassigned',total:0};if(x.converted_amount!=null)acc[key].total+=Number(x.converted_amount);return acc;},{}));
    res.json({basis:'Cash basis · KES totals; non-KES entries are converted with effective-dated recorded rates where available.',currency:'KES',kpis:{income:summary.income,expenses:summary.expenses,net:summary.net,budget,budgetActual,budgetUtilization:budget?Math.round(budgetActual/budget*10000)/100:0,committed:committedItems.reduce((s,x)=>x.currency==='KES'?s+Number(x.amount):s,0)},income,expenses,incomeEntries,committedItems,categoryBreakdown:summary.expensesByCategory,projectBreakdown,budgetBreakdown:grants,monthly,unconverted:[...income,...expenses].filter(x=>x.converted_amount==null).length});
  }catch(e){next(e);}
});

router.post('/income',requireModulePermission(MODULE,'create'),async(req,res,next)=>{
  try{const b=req.body||{};if(!String(b.source||'').trim()||!b.received_date||!Number.isFinite(Number(b.amount))||Number(b.amount)<=0)return res.status(400).json({error:'Source, received date and positive amount are required.'});let project=null;if(b.project_id){project=await db.get('SELECT id,department_id,grant_id,project_lead_user_id FROM erp_projects WHERE id=$1',[b.project_id]);if(!project)return res.status(404).json({error:'Project not found.'});if(req.permissionScope==='project'&&Number(project.project_lead_user_id)!==Number(req.erpUser.id))return res.status(403).json({error:'Project is outside your authorized scope.'});if(req.permissionScope==='department'&&Number(project.department_id)!==Number(req.erpUser.department_id))return res.status(403).json({error:'Department is outside your authorized scope.'});}const grantId=b.grant_id||project?.grant_id||null;if(project&&grantId&&Number(project.grant_id)!==Number(grantId))return res.status(400).json({error:'Selected grant does not fund the selected project.'});if(grantId){const grant=await db.get('SELECT id,department_id FROM erp_grants WHERE id=$1',[grantId]);if(!grant)return res.status(404).json({error:'Grant not found.'});if(req.permissionScope==='project'&&!await db.get('SELECT 1 FROM erp_projects WHERE grant_id=$1 AND project_lead_user_id=$2',[grantId,req.erpUser.id]))return res.status(403).json({error:'Grant is outside your authorized scope.'});if(req.permissionScope==='department'&&Number(grant.department_id)!==Number(req.erpUser.department_id))return res.status(403).json({error:'Grant is outside your authorized scope.'});}const departmentId=project?.department_id||req.erpUser.department_id||null;const number=await nextDocumentNumber('INC');const row=await db.get(`INSERT INTO erp_income_entries(income_number,source,description,received_date,amount,currency,converted_amount,exchange_rate,grant_id,project_id,department_id,reference,attachment_document_id,status,created_by) VALUES($1,$2,$3,$4::date,$5,$6,NULL,NULL,$7,$8,$9,$10,$11,'draft',$12) RETURNING *`,[number,String(b.source).trim(),String(b.description||''),b.received_date,Number(b.amount),b.currency||'KES',grantId,project?.id||null,departmentId,String(b.reference||''),b.attachment_document_id||null,req.erpUser.id]);await logAudit(db,{actor:req.erpUser,req,moduleCode:MODULE,recordType:'income_entry',recordId:String(row.id),recordNumber:number,action:'create',newValues:{source:row.source,amount:row.amount,currency:row.currency}});res.status(201).json(row);}catch(e){next(e);}
});

router.put('/income/:id',requireModulePermission(MODULE,'edit'),async(req,res,next)=>{
  try{const b=req.body||{};const old=await db.get("SELECT * FROM erp_income_entries WHERE id=$1 AND status='draft'",[req.params.id]);if(!old)return res.status(404).json({error:'Editable income draft not found.'});if(!(await incomeInScope(old,req)))return res.status(403).json({error:'Income record is outside your authorized scope.'});const projectId=b.project_id??old.project_id,grantId=b.grant_id??old.grant_id;const project=projectId?await db.get('SELECT id,grant_id,department_id FROM erp_projects WHERE id=$1',[projectId]):null;if(projectId&&!project)return res.status(404).json({error:'Project not found.'});if(project&&grantId&&Number(project.grant_id)!==Number(grantId))return res.status(400).json({error:'Selected grant does not fund the selected project.'});const target={...old,project_id:projectId,grant_id:grantId,department_id:project?.department_id||old.department_id};if(!(await incomeInScope(target,req)))return res.status(403).json({error:'Updated project, grant or department is outside your authorized scope.'});const row=await db.get(`UPDATE erp_income_entries SET source=$1,description=$2,received_date=$3::date,amount=$4,currency=$5,grant_id=$6,project_id=$7,department_id=$8,reference=$9,attachment_document_id=$10,updated_at=NOW() WHERE id=$11 RETURNING *`,[String(b.source||old.source),String(b.description??old.description),b.received_date||old.received_date,Number(b.amount||old.amount),b.currency||old.currency,grantId,projectId,target.department_id,String(b.reference??old.reference),b.attachment_document_id??old.attachment_document_id,old.id]);await logAudit(db,{actor:req.erpUser,req,moduleCode:MODULE,recordType:'income_entry',recordId:String(row.id),recordNumber:row.income_number,action:'edit',previousValues:{source:old.source,amount:old.amount,status:old.status},newValues:{source:row.source,amount:row.amount,status:row.status}});res.json(row);}catch(e){next(e);}
});

router.post('/income/:id/submit',requireModulePermission(MODULE,'submit'),async(req,res,next)=>{
  try{const row=await db.get("SELECT * FROM erp_income_entries WHERE id=$1 AND status='draft'",[req.params.id]);if(!row)return res.status(409).json({error:'Income entry is not a draft.'});if(!(await incomeInScope(row,req)))return res.status(403).json({error:'Income record is outside your authorized scope.'});const approval=await require('../../services/approvalEngine').submitForApproval({documentType:'income_entry',documentId:row.id,documentNumber:row.income_number,moduleCode:MODULE,title:`Income received: ${row.source}`,requester:req.erpUser,departmentId:row.department_id,projectId:row.project_id,amount:row.amount,currency:row.currency,req});const updated=await db.get("UPDATE erp_income_entries SET status='pending_approval',approval_request_id=$1,updated_at=NOW() WHERE id=$2 RETURNING *",[approval.id,row.id]);await logAudit(db,{actor:req.erpUser,req,moduleCode:MODULE,recordType:'income_entry',recordId:String(row.id),recordNumber:row.income_number,action:'submit',relatedApprovalId:approval.id});res.json(updated);}catch(e){if(e.status)return res.status(e.status).json({error:e.message});next(e);}
});

router.post('/export-audit',requireModulePermission(MODULE,'export'),async(req,res,next)=>{try{await logAudit(db,{actor:req.erpUser,req,moduleCode:MODULE,recordType:'income_expenses_report',action:'export',newValues:{filters:req.body?.filters||{},format:req.body?.format||'csv'}});res.json({ok:true});}catch(e){next(e);}});

module.exports=router;
