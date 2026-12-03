import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  accrualsPageAllowed,
  advanceRequestsPageAllowed,
  allowancePoliciesPageAllowed,
  canMutateAccruals,
  canMutateAdvanceRequests,
  canMutateAllowancePolicies,
  canMutateFinePolicies,
  canMutateManual,
  canMutatePayroll,
  canMutateSalesPolicies,
  canMutateTimesheets,
  canMutateVedomost,
  finePoliciesPageAllowed,
  isPayrollStaffRole,
  manualPageAllowed,
  payrollPageAllowed,
  salesPoliciesPageAllowed,
  timesheetsPageAllowed,
  vedomostPageAllowed,
} from './payroll-access';

test('payroll hub: exact /payroll grant; nested pages do not unlock hub', () => {
  assert.equal(payrollPageAllowed({ bypass: true, allowed: [] }), true);
  assert.equal(payrollPageAllowed({ bypass: false, allowed: ['/payroll'] }), true);
  assert.equal(
    payrollPageAllowed({ bypass: false, allowed: ['/payroll/timesheets'] }),
    false,
  );
  assert.equal(
    payrollPageAllowed({ bypass: false, allowed: ['/payroll/advance-requests'] }),
    false,
  );
  assert.equal(payrollPageAllowed({ bypass: false, allowed: ['/catalog/sales-policies'] }), false);
});

test('dedicated payroll pages: own grant only', () => {
  assert.equal(
    advanceRequestsPageAllowed({ bypass: false, allowed: ['/payroll/advance-requests'] }),
    true,
  );
  assert.equal(
    timesheetsPageAllowed({ bypass: false, allowed: ['/payroll/timesheets'] }),
    true,
  );
  assert.equal(accrualsPageAllowed({ bypass: false, allowed: ['/payroll/accruals'] }), true);
  assert.equal(vedomostPageAllowed({ bypass: false, allowed: ['/payroll/vedomost'] }), true);
  assert.equal(manualPageAllowed({ bypass: false, allowed: ['/payroll/manual'] }), true);
  assert.equal(
    finePoliciesPageAllowed({ bypass: false, allowed: ['/payroll/fine-policies'] }),
    true,
  );
  assert.equal(
    allowancePoliciesPageAllowed({ bypass: false, allowed: ['/payroll/allowance-policies'] }),
    true,
  );
  assert.equal(
    salesPoliciesPageAllowed({ bypass: false, allowed: ['/catalog/sales-policies'] }),
    true,
  );
  assert.equal(
    timesheetsPageAllowed({ bypass: false, allowed: ['/payroll'] }),
    false,
  );
  assert.equal(
    finePoliciesPageAllowed({ bypass: false, allowed: ['/payroll/allowance-policies'] }),
    false,
  );
});

test('mutate: HR yes, manager no; staff includes manager', () => {
  assert.equal(canMutatePayroll('hr'), true);
  assert.equal(canMutatePayroll('manager'), false);
  assert.equal(canMutateAdvanceRequests('tenant_admin'), true);
  assert.equal(canMutateAdvanceRequests('manager'), false);
  assert.equal(canMutateTimesheets('hr'), true);
  assert.equal(canMutateTimesheets('manager'), false);
  assert.equal(canMutateAccruals('hr'), true);
  assert.equal(canMutateAccruals('manager'), false);
  assert.equal(canMutateVedomost('hr'), true);
  assert.equal(canMutateVedomost('manager'), false);
  assert.equal(canMutateManual('hr'), true);
  assert.equal(canMutateManual('manager'), false);
  assert.equal(canMutateFinePolicies('hr'), true);
  assert.equal(canMutateFinePolicies('manager'), false);
  assert.equal(canMutateAllowancePolicies('hr'), true);
  assert.equal(canMutateAllowancePolicies('manager'), false);
  assert.equal(canMutateSalesPolicies('hr'), true);
  assert.equal(canMutateSalesPolicies('manager'), false);
  assert.equal(isPayrollStaffRole('manager'), true);
  assert.equal(isPayrollStaffRole('employee'), false);
});
