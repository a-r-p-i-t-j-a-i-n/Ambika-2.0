/**
 * Vendor Voucher routes (Purchase FMS — Step 1.11).
 * Base path: /api/v1/procurement/vouchers
 */
import { Router } from 'express';
import { protect } from '../../../middleware/auth.middleware.js';
import { requirePermission } from '../../../middleware/permission.middleware.js';
import validate from '../../../middleware/validate.js';
import { voucherController as c } from './voucher.controller.js';
import {
  createVoucherSchema,
  updateVoucherSchema,
  postVoucherSchema,
  cancelVoucherSchema,
  voucherQuerySchema,
  mongoIdParamSchema,
  invoiceIdParamSchema,
  expenseLinkQuerySchema,
  previewPurchasePdfSchema,
} from './voucher.validation.js';

const router = Router();
router.use(protect);

router.route('/')
  .get(validate(voucherQuerySchema, 'query'), c.getAll)
  .post(validate(createVoucherSchema), c.create);

router.get('/stats', c.getStats);
// Voucher PDF from an invoice, before any voucher exists — streams the PDF, persists nothing.
router.post('/preview-pdf', validate(previewPurchasePdfSchema), c.previewPdf);
router.get('/by-invoice/:invoiceId', validate(invoiceIdParamSchema, 'params'), c.getByInvoice);
// PO / GRN an expense voucher can be raised against right now.
router.get('/expense-links', validate(expenseLinkQuerySchema, 'query'), c.getExpenseLinkOptions);

router.route('/:id')
  .get(validate(mongoIdParamSchema, 'params'), c.getById)
  .patch(validate(mongoIdParamSchema, 'params'), validate(updateVoucherSchema), c.update)
  .delete(requirePermission('procurement.deleteVoucher'), validate(mongoIdParamSchema, 'params'), c.remove);

router.post('/:id/post',   validate(mongoIdParamSchema, 'params'), validate(postVoucherSchema), c.post);
router.post('/:id/cancel', validate(mongoIdParamSchema, 'params'), validate(cancelVoucherSchema), c.cancel);
router.post('/:id/pdf',    validate(mongoIdParamSchema, 'params'), c.generatePdf);

export default router;
