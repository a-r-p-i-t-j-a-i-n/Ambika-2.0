import { createApi, fetchBaseQuery } from '@reduxjs/toolkit/query/react';
import { logout } from '../slices/authSlice';

const rawBaseQuery = fetchBaseQuery({
  baseUrl: import.meta.env.VITE_API_URL || 'http://localhost:5000/api/v1',
  prepareHeaders: (headers, { type }) => {
    const token = localStorage.getItem('token');
    if (token) {
      headers.set('authorization', `Bearer ${token}`);
    }
    // Changes say which screen they came from, so the Recycle Bin can show
    // where something was deleted.
    if (type === 'mutation') headers.set('x-client-page', window.location.pathname);
    return headers;
  },
});

// Wrap so an expired / invalid token (401) anywhere clears the session instead
// of leaving the user stuck in a half-loaded shell. The login call is exempt
// (a bad password is a normal 401, not a stale session).
const baseQueryWithAuthGuard = async (args, api, extraOptions) => {
  const result = await rawBaseQuery(args, api, extraOptions);
  const url = typeof args === 'string' ? args : args?.url;
  const isLoginCall = String(url || '').includes('/auth/login');
  if (result.error && result.error.status === 401 && !isLoginCall) {
    api.dispatch(logout());
  }
  return result;
};

export const baseApi = createApi({
  reducerPath: 'api',
  baseQuery: baseQueryWithAuthGuard,
  // Refetch active queries when the user refocuses the tab or the network
  // reconnects — keeps live views (My Tasks, task page, trackers) current.
  refetchOnFocus: true,
  refetchOnReconnect: true,
  tagTypes: [
    'Party', 'Vendor', 'Transporter', 'SKU', 'Machine', 'MachineOperator', 'Order', 'DispatchControl', 'DispatchDashboard', 'Comparison',
    'Schedule', 'Challan', 'Invoice', 'SalesInvoice', 'Auth', 'PPC', 'Shipment', 'Payment',
    'TransportBill', 'Employees',
    'FmsDoerAssignments', 'FmsTasks',
    'AccessUsers', 'AccessRoles', 'AccessAudit',
    'Pricing', 'PriceHistory', 'PriceApprovals', 'Quote', 'CompanySettings',
    'PricingReviewers', 'PricingDocuments', 'PricingAnalytics',
    'O2DProcess', 'O2DStepDef', 'O2DMyTasks', 'O2DDashboard', 'O2DTemplate', 'Notification',
    'Indent', 'IndentStats','OrderIntake',
    'PurchaseOrder', 'PurchaseOrderStats', 'RateChange',
    'FollowUp', 'FollowUpStats',
    'ProformaInvoice', 'ProformaInvoiceStats',
    'AdvancePayment', 'AdvancePaymentStats',

    'Grn', 'GrnStats', 'InventoryStock', 'InventoryMovement',
    'ImsOverview', 'ImsDashboard', 'ImsPolicy', 'ImsMovement',
    'RmOverview', 'RmDashboard', 'RmPolicy', 'RmMovement', 'RmConversion',
    'FgOverview', 'FgDashboard', 'FgPolicy', 'FgMovement',
    'ScrapOverview', 'ScrapDashboard', 'ScrapRecord', 'ScrapStock', 'ScrapMovement', 'ScrapBuyer',
    'Dpr', 'DprBoard', 'DprMaster',
    'ServiceCompletion', 'ServiceCompletionStats',
    'IncomingQc', 'IncomingQcStats',
    'VendorInvoice', 'VendorInvoiceStats', 'Voucher', 'VoucherStats',
    'TallyEntry', 'TallyEntryStats', 'FinalPayment', 'FinalPaymentStats',
    'Approval', 'SignatureProfile',
    'ProductionPlan',

  ],
  endpoints: () => ({}),
});
