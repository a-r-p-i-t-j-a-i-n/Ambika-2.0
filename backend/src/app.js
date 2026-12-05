import express from 'express';
import path from 'path';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import compression from 'compression';
import rateLimit from 'express-rate-limit';
import mongoSanitize from 'express-mongo-sanitize';
import hpp from 'hpp';
import env from './config/env.js';
import errorHandler from './middleware/errorHandler.js';
import { AppError } from './utils/apiResponse.js';

// ── Route Imports     ───────────────────────────────────────────
import authRoutes    from './modules/auth/auth.routes.js';
import clientRoutes  from './modules/clients/client.routes.js';
import skuRoutes     from './modules/skus/sku.routes.js';
import poRoutes      from './modules/purchase-orders/purchase-order.routes.js';
//  Unified Order Management (O2D)
import orderRoutes    from './modules/order/order.routes.js';
import partyRoutes    from './modules/clients/party.routes.js';
import machineRoutes  from './modules/masters/machines/machine.routes.js';
import machineOperatorRoutes from './modules/masters/machine-operators/machineOperator.routes.js';
import scheduleRoutes from './modules/schedule/schedule.routes.js';
import challanRoutes  from './modules/challan/challan.routes.js';
import fmsRoutes      from './modules/fms/fms.routes.js';
import ppcRoutes      from './modules/ppc/ppc.routes.js';
import dprRoutes      from './modules/ppc/dpr.routes.js';
import productionPlanRoutes from './modules/ppc/productionPlanEntry.routes.js';
import dispatchControlRoutes from './modules/dispatch-control/dispatch-control.routes.js';
import uploadRoutes from './common/uploads/upload.routes.js';
import salesInvoiceRoutes from './modules/invoice/invoice.routes.js';
import o2dFulfillmentRoutes from './modules/o2d-fulfillment/o2d-fulfillment.routes.js';
import accessControlRoutes from './modules/access-control/access-control.routes.js';
import pricingRoutes from './modules/pricing/pricing.routes.js';
import quoteRoutes from './modules/quotes/quote.routes.js';
import o2dFmsRoutes from './modules/o2d-fms/o2d-fms.routes.js';
import suiteLinkRoutes from './modules/o2d-fms/suite-link.routes.js';
import notificationRoutes from './modules/notifications/notification.routes.js';
import orderIntakeRoutes from './modules/order-intake/order-intake.routes.js';
// Purchase FMS
import indentRoutes from './modules/procurement/indent/indent.routes.js';
import vendorPoRoutes from './modules/procurement/purchase-order/purchaseOrder.routes.js';
import followUpRoutes from './modules/procurement/follow-up/followUp.routes.js';
import proformaInvoiceRoutes from './modules/procurement/proforma-invoice/proformaInvoice.routes.js';
import advancePaymentRoutes from './modules/procurement/advance-payment/advancePayment.routes.js';

// Shared inventory stock-movement foundation (reused by GRN etc.)
import inventoryRoutes from './modules/inventory/inventory.routes.js';
import imsRoutes from './modules/inventory/ims.routes.js';
import rmImsRoutes from './modules/inventory/rmIms.routes.js';
import fgImsRoutes from './modules/inventory/fgIms.routes.js';
import scrapImsRoutes from './modules/inventory/scrapIms.routes.js';
import grnRoutes from './modules/procurement/grn/grn.routes.js';
import serviceCompletionRoutes from './modules/procurement/service-completion/serviceCompletion.routes.js';
import incomingQcRoutes from './modules/procurement/incoming-qc/incomingQc.routes.js';
import vendorInvoiceRoutes from './modules/procurement/vendor-invoice/vendorInvoice.routes.js';
import voucherRoutes from './modules/procurement/voucher/voucher.routes.js';
import tallyEntryRoutes from './modules/procurement/tally-entry/tallyEntry.routes.js';
import finalPaymentRoutes from './modules/procurement/final-payment/finalPayment.routes.js';
import stepQueueRoutes from './modules/procurement/stepQueue.routes.js';
import rateChangeRoutes from './modules/procurement/rate-change/rateChange.routes.js';
import savedDraftsRoutes from './modules/procurement/saved-drafts/savedDrafts.routes.js';
import cascadeDeleteRoutes from './modules/procurement/cascade-delete/cascadeDelete.routes.js';
import vendorRoutes from './modules/vendors/vendor.routes.js';
import transporterRoutes from './modules/transporters/transporter.routes.js';
import approvalRoutes from './modules/approvals/approval.routes.js';
import fmsDoerRoutes from './modules/fms-doers/fmsDoer.routes.js';
import { fmsWorkflowSync } from './modules/fms-doers/fmsDoerSync.middleware.js';
import { getInvoiceNumberIndexStatus } from './modules/procurement/vendor-invoice/invoiceNumberIndexGuard.js';
import recycleBinRoutes from './modules/recycle-bin/recycleBin.routes.js';
import { requestContext } from './middleware/requestContext.js';



const app = express();

// Trust the reverse proxy (Render) to properly set X-Forwarded-For headers
app.set('trust proxy', 1);

// ── Security Middleware ─────────────────────────────────────
// Allow the (different-origin) frontend to load files/images served by this API
// — otherwise Helmet's default same-origin CORP blocks attachment previews.
app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
app.use(cors({ origin: '*', credentials: true }));
app.use(mongoSanitize());
app.use(hpp());

// ── Rate Limiting — DISABLED ────────────────────────────────────
// The app polls / refetches several endpoints continuously, so a global /api
// limiter tripped easily and returned 429 on normal use (including login).
// Removed per request. To re-enable, uncomment the block below.
// const limiter = rateLimit({
//   windowMs: env.RATE_LIMIT_WINDOW_MS,
//   max: env.RATE_LIMIT_MAX,
//   message: { success: false, message: 'Too many requests, please try again later.' },
//   standardHeaders: true,
//   legacyHeaders: false,
// });
// app.use('/api', limiter);

// ── Body Parsing & Compression ──────────────────────────────
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));
app.use(requestContext); // lets the Recycle Bin see who deleted, from which screen
app.use(compression());

// ── Logging ─────────────────────────────────────────────────
if (env.NODE_ENV === 'development') {
  app.use(morgan('dev'));
} else {
  app.use(morgan('combined'));
}

// ── Health Check ────────────────────────────────────────────
// Root + /health respond 200 so platform health checks (Render) and any
// keep-warm pinger don't log spurious 404s on `/`. Kept ultra-light (no DB
// hit) so they're cheap to call frequently.
const healthPayload = (_req, res) => {
  res.json({
    success: true,
    message: 'DPES API is running',
    env: env.NODE_ENV,
    timestamp: new Date().toISOString(),
    // In-memory (no DB hit). Liveness stays 200 either way — see below.
    checks: { vendorInvoiceNumberIndex: getInvoiceNumberIndexStatus().status },
  });
};
app.get('/', healthPayload);
app.head('/', (_req, res) => res.sendStatus(200));
app.get('/health', healthPayload);
app.get('/api/health', healthPayload);
// Readiness of the vendor invoice numbering safeguard (invoiceNumberIndexGuard):
// 200 only once its unique index is confirmed in the database, 503 otherwise.
// Separate from /api/health so one module's index can't fail the whole ERP's
// liveness (the deploy job and keep-warm pingers poll /api/health).
app.get('/api/health/invoice-numbering', (_req, res) => {
  const s = getInvoiceNumberIndexStatus();
  res.status(s.status === 'OK' ? 200 : 503).json({ success: s.status === 'OK', ...s });
});

// ── API Routes ──────────────────────────────────────────────
app.use('/api/v1/auth',            authRoutes);
app.use('/api/v1/clients',         clientRoutes);
app.use('/api/v1/skus',            skuRoutes);
app.use('/api/v1/machines',        machineRoutes);         // Master Data — machines + their assigned operators
app.use('/api/v1/machine-operators', machineOperatorRoutes); // Master Data — operators + their assigned machines
app.use('/api/v1/purchase-orders', poRoutes);
app.use('/api/v1/sales-orders',    orderRoutes); // Unified
app.use('/api/v1/orders',          orderRoutes); // Unified

// Legacy mount points
app.use('/api/v1/parties',   partyRoutes);
app.use('/api/v1/vendors',   vendorRoutes);
app.use('/api/v1/transporters', transporterRoutes);
app.use('/api/v1/schedules', scheduleRoutes);
app.use('/api/v1/challans',  challanRoutes);
app.use('/api/v1/fms',       fmsRoutes);
app.use('/api/v1/ppc',       ppcRoutes);
app.use('/api/v1/dpr',       dprRoutes); // DPR / OEE — shop-floor daily production report + dashboards
app.use('/api/v1/production-plans', productionPlanRoutes); // Party-wise plans, order optional
app.use('/api/v1/dispatch-control', dispatchControlRoutes);
app.use('/api/v1/uploads',          uploadRoutes);
app.use('/api/v1/access-control',   accessControlRoutes);
app.use('/api/v1/pricing',          pricingRoutes);
app.use('/api/v1/quotes',           quoteRoutes);
app.use('/api/v1/sales-invoices',   salesInvoiceRoutes); // O2D Step 2.7/2.8 — invoice & e-way
app.use('/api/v1/o2d-fulfillment',  o2dFulfillmentRoutes); // O2D Steps 2.9–2.13 — delivery/payment/transport
app.use('/api/v1/o2d-fms',          o2dFmsRoutes); // Flow Management System (process tracking)
app.use('/api/v1/suite-link',       suiteLinkRoutes); // Delegation Suite server → ERP (signed, no login)
app.use('/api/v1/notifications',    notificationRoutes);
app.use('/api/v1/order-intake',     orderIntakeRoutes);
app.use('/api/v1/recycle-bin',      recycleBinRoutes); // Deleted items → restore / delete forever (Suite's Recycle Bin page)
// FMS doer tasks follow Purchase FMS progress: after any successful write under
// these paths, re-sync step tasks (post-response; never alters the request).
app.use('/api/v1/procurement', fmsWorkflowSync);
app.use('/api/v1/approvals', fmsWorkflowSync);
app.use('/api/v1/fms-doers', fmsDoerRoutes); // FMS step-wise doer assignment + doer tasks
app.use('/api/v1/procurement/indents', indentRoutes); // Purchase FMS — Purchase Indents
app.use('/api/v1/procurement/purchase-orders', vendorPoRoutes); // Purchase FMS — Vendor POs (Step 1.4)
app.use('/api/v1/procurement/follow-ups', followUpRoutes); // Purchase FMS — Material Follow-ups (Step 1.5)
app.use('/api/v1/procurement/proforma-invoices', proformaInvoiceRoutes); // Purchase FMS — PI Forms (Step 1.6)
app.use('/api/v1/procurement/advance-payments', advancePaymentRoutes); // Purchase FMS — Advance Payments (Step 1.7)

app.use('/api/v1/inventory', inventoryRoutes); // Shared inventory stock-movement foundation
app.use('/api/v1/ims', imsRoutes); // IMS — Packaging & Consumables inventory (built on the stock engine)
app.use('/api/v1/rm-ims', rmImsRoutes); // RM IMS — Raw Material (Coil + Circle) inventory
app.use('/api/v1/fg-ims', fgImsRoutes); // FG IMS — Finished Goods inventory (Production In / Dispatch Out)
app.use('/api/v1/scrap-ims', scrapImsRoutes); // Scrap IMS — cut-by-cut scrap register + scrap stock (Scrap In / Scrap Out)
app.use('/api/v1/procurement/grns', grnRoutes); // Purchase FMS — Goods Receipt Notes (Step 1.8)
app.use('/api/v1/procurement/service-completions', serviceCompletionRoutes); // Purchase FMS — Service Completion (former Step 1.8A; retired — history + legacy records only)
app.use('/api/v1/procurement/incoming-qc', incomingQcRoutes); // Purchase FMS — Incoming QC (Step 1.9)
app.use('/api/v1/procurement/vendor-invoices', vendorInvoiceRoutes); // Purchase FMS — Vendor Invoices (Step 1.10)
app.use('/api/v1/procurement/vouchers', voucherRoutes); // Purchase FMS — Vouchers (Step 1.11)
app.use('/api/v1/procurement/tally-entries', tallyEntryRoutes); // Purchase FMS — Purchase Entry in Tally (Step 1.12)
app.use('/api/v1/procurement/final-payments', finalPaymentRoutes); // Purchase FMS — Make Payment (Step 1.13)
app.use('/api/v1/procurement/step-queues', stepQueueRoutes); // Purchase FMS — records awaiting each step (read-only)
app.use('/api/v1/procurement/rate-changes', rateChangeRoutes); // Purchase FMS — PO Rate Change Approvals + history
app.use('/api/v1/procurement/saved-drafts', savedDraftsRoutes); // Purchase FMS — every saved draft in one list (read-only)
app.use('/api/v1/procurement/cascade-delete', cascadeDeleteRoutes); // Purchase FMS — delete a step with everything resting on it (preview + confirm)
app.use('/api/v1/approvals', approvalRoutes); // Purchase FMS — Generic Digital Approval & Signature engine


// ── Static — uploaded files (served as /uploads/...) ────────
app.use('/uploads', express.static(path.resolve(process.cwd(), 'uploads'), {
  maxAge: '1h',
  fallthrough: true,
}));

// ── 404 Handler ─────────────────────────────────────────────
app.all('*', (req, _res, next) => {
  next(new AppError(`Route ${req.originalUrl} not found`, 404));
});

// ── Global Error Handler ────────────────────────────────────
app.use(errorHandler);

export default app;
