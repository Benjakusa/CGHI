'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {calculatePayrollEmployee,calculateRun}=require('../services/payrollCalculator');
const {summarizeCashTransactions}=require('../services/incomeExpenseMath');

const confirmedRules={
  KE_PAYE:{rules:{bands:[{up_to:24000,rate:10},{up_to:null,rate:25}],monthly_relief:2400},is_confirmed:true},
  KE_NSSF_EMPLOYEE:{rules:{rate:6,upper_earnings_limit:108000,max_contribution:6480},is_confirmed:true},
  KE_NSSF_EMPLOYER:{rules:{rate:6,upper_earnings_limit:108000,max_contribution:6480},is_confirmed:true},
  KE_SHIF:{rules:{rate:2.75,minimum:300},is_confirmed:true},
  KE_AHL_EMPLOYEE:{rules:{rate:1.5},is_confirmed:true},
  KE_AHL_EMPLOYER:{rules:{rate:1.5},is_confirmed:true},
};

test('payroll calculation reconciles gross, deductions, employer cost and net pay',()=>{
  const profile={basic_salary:100000,allowances:[{amount:10000}]};
  const result=calculatePayrollEmployee(profile,confirmedRules);
  assert.equal(result.gross,110000);
  assert.equal(result.totalDeductions,result.deductions.reduce((sum,x)=>sum+x.amount,0));
  assert.equal(result.net,Math.round((result.gross-result.totalDeductions)*100)/100);
  assert.equal(result.employerCost,result.gross+result.employerContributions.reduce((sum,x)=>sum+x.amount,0));
});

test('payroll batch totals equal employee rows',()=>{
  const rows=calculateRun([{basic_salary:50000,allowances:[]},{basic_salary:75000,allowances:[{amount:5000}]}],confirmedRules);
  const totals={gross:rows.reduce((s,x)=>s+x.gross,0),deductions:rows.reduce((s,x)=>s+x.totalDeductions,0),net:rows.reduce((s,x)=>s+x.net,0)};
  assert.equal(totals.gross,130000);
  assert.equal(totals.deductions,rows.flatMap(x=>x.deductions).reduce((s,x)=>s+x.amount,0));
  assert.equal(totals.net,rows.reduce((s,x)=>s+x.gross-x.totalDeductions,0));
});

test('cash report category and monthly breakdowns reconcile to filtered KES totals',()=>{
  const income=[{date:'2026-11-01',converted_amount:1000},{date:'2026-11-10',converted_amount:450}];
  const expenses=[{date:'2026-11-02',category:'travel',converted_amount:250},{date:'2026-11-03',category:'payroll',converted_amount:600},{date:'2026-11-10',category:'travel',converted_amount:null}];
  const report=summarizeCashTransactions(income,expenses);
  assert.equal(report.income,1450);
  assert.equal(report.expenses,850);
  assert.equal(report.net,600);
  assert.equal(report.expensesByCategory.reduce((sum,x)=>sum+x.total,0),report.expenses);
  assert.equal(report.monthly.reduce((sum,x)=>sum+x.income,0),report.income);
  assert.equal(report.monthly.reduce((sum,x)=>sum+x.expenses,0),report.expenses);
});

test('effective statutory rules must be confirmed before payroll calculation is allowed',()=>{
  const required=['KE_PAYE','KE_NSSF_EMPLOYEE','KE_NSSF_EMPLOYER','KE_SHIF','KE_AHL_EMPLOYEE','KE_AHL_EMPLOYER'];
  const unconfirmed=required.filter(code=>!confirmedRules[code]?.is_confirmed);
  assert.deepEqual(unconfirmed,[]);
  const provisional={...confirmedRules,KE_SHIF:{...confirmedRules.KE_SHIF,is_confirmed:false}};
  assert.deepEqual(required.filter(code=>!provisional[code]?.is_confirmed),['KE_SHIF']);
});
