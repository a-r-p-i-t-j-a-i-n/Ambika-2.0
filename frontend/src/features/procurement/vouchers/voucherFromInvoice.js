/** The voucher the Sign & Approve (review) window opens on, from an invoice whose voucher was just prepared. */
export const voucherFromInvoice = (inv, prepared) => ({
  ...prepared, invoiceId: inv._id, invoiceNumber: inv.invoiceNumber, vendorName: inv.vendorName, poNumber: inv.poNumber,
  grnNumbers: inv.grnNumbers?.length ? inv.grnNumbers : [inv.grnNumber].filter(Boolean),
  invoiceAmount: inv.invoiceAmount, advancePaid: inv.advancePaid, netPayableAmount: inv.netPayableAmount,
});
