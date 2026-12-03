import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  bonusAccrualsPageAllowed,
  canMutateBonusAccruals,
  canMutateGphServices,
  canMutateLoans,
  canMutateOneTimeAccruals,
  canMutatePaymentOrders,
  canMutateSalesAccruals,
  canMutateSettlements,
  canMutateTravelExpenses,
  gphServicesPageAllowed,
  isPaymentsStaffRole,
  loansPageAllowed,
  oneTimeAccrualsPageAllowed,
  paymentOrdersPageAllowed,
  salesAccrualsPageAllowed,
  settlementsPageAllowed,
  travelExpensesPageAllowed,
} from './payments-access';

test('payments pages: own grant only; sibling grants do not unlock', () => {
  assert.equal(oneTimeAccrualsPageAllowed({ bypass: true, allowed: [] }), true);
  assert.equal(
    oneTimeAccrualsPageAllowed({ bypass: false, allowed: ['/catalog/one-time-accruals'] }),
    true,
  );
  assert.equal(
    oneTimeAccrualsPageAllowed({
      bypass: false,
      allowed: ['/catalog/one-time-accruals/new'],
    }),
    true,
  );
  assert.equal(
    oneTimeAccrualsPageAllowed({ bypass: false, allowed: ['/catalog/bonus-accruals'] }),
    false,
  );
  assert.equal(
    bonusAccrualsPageAllowed({ bypass: false, allowed: ['/catalog/bonus-accruals'] }),
    true,
  );
  assert.equal(
    salesAccrualsPageAllowed({ bypass: false, allowed: ['/catalog/sales-accruals'] }),
    true,
  );
  assert.equal(
    gphServicesPageAllowed({ bypass: false, allowed: ['/catalog/gph-services'] }),
    true,
  );
  assert.equal(
    settlementsPageAllowed({ bypass: false, allowed: ['/catalog/settlements'] }),
    true,
  );
  assert.equal(
    paymentOrdersPageAllowed({ bypass: false, allowed: ['/catalog/payment-orders'] }),
    true,
  );
  assert.equal(loansPageAllowed({ bypass: false, allowed: ['/catalog/loans'] }), true);
  assert.equal(
    travelExpensesPageAllowed({ bypass: false, allowed: ['/catalog/travel-expenses'] }),
    true,
  );
  assert.equal(
    settlementsPageAllowed({ bypass: false, allowed: ['/catalog/payment-orders'] }),
    false,
  );
  assert.equal(
    loansPageAllowed({ bypass: false, allowed: ['/catalog/travel-expenses'] }),
    false,
  );
});

test('mutate: HR yes, manager no; staff includes manager', () => {
  assert.equal(canMutateOneTimeAccruals('hr'), true);
  assert.equal(canMutateOneTimeAccruals('manager'), false);
  assert.equal(canMutateBonusAccruals('tenant_admin'), true);
  assert.equal(canMutateBonusAccruals('manager'), false);
  assert.equal(canMutateSalesAccruals('hr'), true);
  assert.equal(canMutateSalesAccruals('manager'), false);
  assert.equal(canMutateGphServices('hr'), true);
  assert.equal(canMutateGphServices('manager'), false);
  assert.equal(canMutateSettlements('hr'), true);
  assert.equal(canMutateSettlements('manager'), false);
  assert.equal(canMutatePaymentOrders('hr'), true);
  assert.equal(canMutatePaymentOrders('manager'), false);
  assert.equal(canMutateLoans('hr'), true);
  assert.equal(canMutateLoans('manager'), false);
  assert.equal(canMutateTravelExpenses('hr'), true);
  assert.equal(canMutateTravelExpenses('manager'), false);
  assert.equal(isPaymentsStaffRole('manager'), true);
  assert.equal(isPaymentsStaffRole('employee'), false);
});
