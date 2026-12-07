import { baseApi } from './baseApi';
import { fetchAllPages } from './fetchAllPages';

// Item History Master (Pricing & Revenue) — one READ-ONLY load of three existing
// list APIs (GET only, every page). No new backend API, nothing is written.
// The model in features/pricing/itemHistory/itemHistoryModel.js works it out.
//
// Listens to the same cache tags every GRN / Incoming QC / Vendor action already
// clears, so the page refreshes by itself after a GRN or QC is saved.

const PAGE = 1000; // the max `limit` these list endpoints accept (PAGINATION.MAX_LIMIT)

const GRN_FIELDS = [
  'grnNumber', 'grnDate', 'receivedAt', 'completedAt', 'createdAt', 'grnStatus', 'qcStatus',
  'poNumber', 'isWithoutPo', 'vendorId', 'vendorName', 'vendorPhone', 'invoiceNumber', 'challanNumber',
  'receivedBy', 'preparedBy', 'howItemReceived', 'items', 'isDeleted',
].join(',');
const QC_FIELDS = ['qcNumber', 'qcDate', 'qcStatus', 'grnId', 'items', 'isDeleted'].join(',');
const VENDOR_FIELDS = ['name', 'location', 'state', 'contactPerson', 'phone'].join(',');

export const itemHistoryApi = baseApi.injectEndpoints({
  endpoints: (builder) => ({
    getItemHistorySource: builder.query({
      async queryFn(_arg, _api, _extra, baseQuery) {
        const [grns, qcs, vendors] = await Promise.all([
          fetchAllPages(baseQuery, '/procurement/grns', PAGE, {
            params: { grnStatus: 'RECEIVED,PARTIAL_RECEIVED,FULLY_RECEIVED', fields: GRN_FIELDS, sort: 'grnDate' },
          }),
          fetchAllPages(baseQuery, '/procurement/incoming-qc', PAGE, {
            params: { qcStatus: 'PASSED,FAILED,PARTIAL', fields: QC_FIELDS, sort: 'qcDate' },
          }),
          fetchAllPages(baseQuery, '/vendors', PAGE, { params: { fields: VENDOR_FIELDS, sort: 'name' } }),
        ]);
        const failed = grns.error || qcs.error;
        if (failed) return { error: failed };
        return {
          data: {
            grns: grns.rows,
            qcs: qcs.rows,
            // The vendor master only adds city / contact — the page still works without it.
            vendors: vendors.error ? [] : vendors.rows,
            capped: !!(grns.capped || qcs.capped),
            loadedAt: Date.now(),
          },
        };
      },
      providesTags: ['Grn', 'IncomingQc', 'Vendor'],
      keepUnusedDataFor: 600,
    }),
  }),
});

export const { useGetItemHistorySourceQuery } = itemHistoryApi;
