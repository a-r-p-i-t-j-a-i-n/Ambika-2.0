import React, { useState } from 'react';
import VoucherFormDialog from './VoucherFormDialog';
import VoucherSignApproveDialog from './VoucherSignApproveDialog';
import VendorInvoiceFormDialog from '../vendor-invoices/VendorInvoiceFormDialog';
import { voucherFromInvoice } from './voucherFromInvoice';

/**
 * Quick Action "Create Bill Passing Voucher" (Purchase FMS hub, My FMS Tasks). Either pick an existing payment-pending
 * invoice (the voucher form), or — the Step 1.11 path — enter the vendor invoice for a GRN whose invoice is marked
 * received; saving it prepares the voucher, which opens straight in its review screen to be confirmed.
 */
const BillPassingQuickAction = ({ open, onClose, onReviewExisting }) => {
  const [invoiceOpen, setInvoiceOpen] = useState(false);
  const [review, setReview] = useState(null);

  const closeAll = () => { setInvoiceOpen(false); setReview(null); onClose?.(); };
  return (
    <>
      <VoucherFormDialog open={Boolean(open) && !invoiceOpen && !review} onClose={closeAll}
        onReviewExisting={onReviewExisting} onEnterInvoice={() => setInvoiceOpen(true)} />
      {open && invoiceOpen && (
        <VendorInvoiceFormDialog open
          onClose={(saved, result) => {
            setInvoiceOpen(false);
            if (saved && result?.preparedVoucher?._id) setReview(voucherFromInvoice(result.invoice || {}, result.preparedVoucher));
            else if (saved) closeAll();
          }} />
      )}
      {open && review && <VoucherSignApproveDialog key={review._id || 'new'} voucher={review} onClose={closeAll} />}
    </>
  );
};

export default BillPassingQuickAction;
