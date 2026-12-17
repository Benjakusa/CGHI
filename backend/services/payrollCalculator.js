'use strict';

function money(value) { return Math.round((Number(value || 0) + Number.EPSILON) * 100) / 100; }

function progressiveTax(amount, bands, relief = 0) {
  let lower = 0;
  let tax = 0;
  const income = Math.max(0, Number(amount || 0));
  for (const band of bands || []) {
    const upper = band.up_to == null ? Infinity : Number(band.up_to);
    const taxable = Math.max(0, Math.min(income, upper) - lower);
    tax += taxable * Number(band.rate || 0) / 100;
    lower = upper;
    if (income <= upper) break;
  }
  return money(Math.max(0, tax - Number(relief || 0)));
}

function calculatePayrollEmployee(profile, rules) {
  const gross = money(Number(profile.basic_salary || 0) + (profile.allowances || []).reduce((sum, item) => sum + Number(item.amount || 0), 0));
  const rule = (code) => rules[code]?.rules || {};
  const nssfR = rule('KE_NSSF_EMPLOYEE');
  const nssfErR = rule('KE_NSSF_EMPLOYER');
  const shifR = rule('KE_SHIF');
  const housingR = rule('KE_AHL_EMPLOYEE');
  const housingErR = rule('KE_AHL_EMPLOYER');
  const nssf = money(Math.min(Number(nssfR.max_contribution ?? Infinity), Math.min(gross, Number(nssfR.upper_earnings_limit ?? gross)) * Number(nssfR.rate || 0) / 100));
  const nssfEmployer = money(Math.min(Number(nssfErR.max_contribution ?? Infinity), Math.min(gross, Number(nssfErR.upper_earnings_limit ?? gross)) * Number(nssfErR.rate || 0) / 100));
  const shif = money(gross > 0 ? Math.max(Number(shifR.minimum || 0), gross * Number(shifR.rate || 0) / 100) : 0);
  const housing = money(gross * Number(housingR.rate || 0) / 100);
  const housingEmployer = money(gross * Number(housingErR.rate || 0) / 100);
  const payeR = rule('KE_PAYE');
  const taxable = Math.max(0, gross - nssf - shif - housing);
  const paye = progressiveTax(taxable, payeR.bands, payeR.monthly_relief || 0);
  const deductions = [
    { code: 'PAYE', label: 'PAYE', amount: paye },
    { code: 'NSSF', label: 'NSSF', amount: nssf },
    { code: 'SHIF', label: 'SHIF', amount: shif },
    { code: 'AHL', label: 'Housing Levy', amount: housing },
    ...(profile.voluntary_deductions || []).map((item) => ({ code: item.code || 'VOLUNTARY', label: item.label || 'Voluntary deduction', amount: money(item.amount) })),
  ];
  const employerContributions = [
    { code: 'NSSF_ER', label: 'Employer NSSF', amount: nssfEmployer },
    { code: 'AHL_ER', label: 'Employer Housing Levy', amount: housingEmployer },
  ];
  const totalDeductions = money(deductions.reduce((sum, item) => sum + item.amount, 0));
  const employerCost = money(gross + employerContributions.reduce((sum, item) => sum + item.amount, 0));
  return { gross, deductions, totalDeductions, employerContributions, employerCost, net: money(Math.max(0, gross - totalDeductions)) };
}

function calculateRun(profiles, rules) {
  return profiles.map((profile) => ({ profile, ...calculatePayrollEmployee(profile, rules) }));
}

module.exports = { money, progressiveTax, calculatePayrollEmployee, calculateRun };
