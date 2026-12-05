const test = require('node:test');
const assert = require('node:assert/strict');

const invoice = require('../lib/invoice');
const pricing = require('../lib/pricing');
const reports = require('../lib/reports');

function makeOrder({ item, coupon = '' }) {
  const totals = pricing.computeTotals([item], coupon);

  // Match the persisted order fields produced by routes/orders.js. The item
  // deliberately has HSN but no gstRate, as that route currently stores it.
  return {
    id: 1,
    date: '05/12/2026',
    customer: 'In-memory customer',
    paymentMode: 'cash',
    status: 'completed',
    items: [item],
    coupon,
    subtotal: totals.subtotal,
    discount: totals.discount,
    tax: totals.tax,
    total: totals.total
  };
}

test('invoice applies the ledger HSN GST slab when order line has no gstRate', () => {
  const order = makeOrder({
    item: { id: 1, sku: 'RICE-001', name: 'Rice', hsn: '1006', price: 100, qty: 1 }
  });

  const ledgerFigures = pricing.computeTotals(order.items, order.coupon);
  const invoiceFigures = invoice.computeInvoiceFigures(order);

  assert.deepEqual(
    { tax: ledgerFigures.tax, cgst: ledgerFigures.cgst, sgst: ledgerFigures.sgst, total: ledgerFigures.total },
    { tax: 5, cgst: 2.5, sgst: 2.5, total: 105 }
  );
  assert.deepEqual(
    {
      gstPercent: invoiceFigures.rows[0].gstPercent,
      tax: invoiceFigures.tax,
      cgst: invoiceFigures.cgst,
      sgst: invoiceFigures.sgst,
      total: invoiceFigures.total
    },
    { gstPercent: 5, tax: 5, cgst: 2.5, sgst: 2.5, total: 105 }
  );
});

test('invoice and ledger apply SAVE10 to subtotal and tax the discounted HSN amount', () => {
  const order = makeOrder({
    item: { id: 1, sku: 'RICE-001', name: 'Rice', hsn: '1006', price: 1000, qty: 1 },
    coupon: 'SAVE10'
  });

  const ledgerFigures = pricing.computeTotals(order.items, order.coupon);
  const invoiceFigures = invoice.computeInvoiceFigures(order);

  assert.deepEqual(
    { discount: ledgerFigures.discount, tax: ledgerFigures.tax, total: ledgerFigures.total },
    { discount: 100, tax: 45, total: 945 }
  );
  assert.deepEqual(
    { discount: invoiceFigures.discount, tax: invoiceFigures.tax, total: invoiceFigures.total },
    { discount: 100, tax: 45, total: 945 }
  );
  assert.equal(invoiceFigures.rows[0].gstPercent, 5);
  assert.equal(invoiceFigures.rows[0].lineTax, 45);
});

test('invoice and ledger both enforce WELCOME maxDiscount cap', () => {
  const order = makeOrder({
    item: { id: 1, sku: 'RICE-001', name: 'Rice', hsn: '1006', price: 3000, qty: 1 },
    coupon: 'WELCOME'
  });

  const ledgerFigures = pricing.computeTotals(order.items, order.coupon);
  const invoiceFigures = invoice.computeInvoiceFigures(order);

  assert.equal(ledgerFigures.discount, 100);
  assert.equal(invoiceFigures.discount, 100);
  assert.equal(invoiceFigures.tax, 145);
  assert.equal(invoiceFigures.total, 3045);
  assert.doesNotMatch(invoice.render(order), /Invoice computed total/);
});

test('GST reconciliation matches ledger figures and skips cancelled orders', () => {
  const order = makeOrder({
    item: { id: 1, sku: 'RICE-001', name: 'Rice', hsn: '1006', price: 100, qty: 1 }
  });
  const cancelledOrder = { ...order, id: 2, status: 'cancelled' };

  const reconciliation = reports.getGstReconciliation({ orders: [order, cancelledOrder] });

  assert.equal(reconciliation.totalChecked, 1);
  assert.equal(reconciliation.mismatchCount, 0);
  assert.equal(reconciliation.totalDelta, 0);
  assert.deepEqual(
    {
      ledgerTax: reconciliation.rows[0].ledgerTax,
      invoiceTax: reconciliation.rows[0].invoiceTax,
      ledgerTotal: reconciliation.rows[0].ledgerTotal,
      invoiceTotal: reconciliation.rows[0].invoiceTotal,
      matched: reconciliation.rows[0].matched
    },
    { ledgerTax: 5, invoiceTax: 5, ledgerTotal: 105, invoiceTotal: 105, matched: true }
  );
});
