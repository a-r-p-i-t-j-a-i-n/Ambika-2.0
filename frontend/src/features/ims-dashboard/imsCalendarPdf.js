/**
 * IMS Calendar → the Dispatch Calendar's own month-grid print (the same code
 * the Dispatch and Purchase Item Delivery calendars print with). Only the card
 * types and the wording are IMS: IN / OUT for stock, PLANT / JW for scrap.
 */
import dayjs from 'dayjs';
import { downloadPlanCalendarPdf, printPlanCalendar } from '../../utils/printDispatchCalendar';
import { IN_COLOR, JOBWORK_COLOR, OUT_COLOR, PLANT_COLOR } from './imsCalendarEvents';

const TYPES = {
  in: { label: 'Stock in', short: 'IN', color: IN_COLOR },
  out: { label: 'Stock out', short: 'OUT', color: OUT_COLOR },
  plant: { label: 'Plant', short: 'PLANT', color: PLANT_COLOR },
  jobwork: { label: 'Job work', short: 'JW', color: JOBWORK_COLOR },
};

/** payload: { title, store, year, month, events, filters: [[label, value] ×3], search } */
const optionsOf = (p) => ({
  month: dayjs(new Date(p.year, p.month, 1)).toISOString(),
  events: p.events,
  filters: {
    contentLabel: p.filters[0]?.[1] || 'All',
    partyLabel: p.filters[1]?.[1] || 'All',
    statusLabel: p.filters[2]?.[1] || 'All',
    search: p.search || '',
  },
  title: p.title,
  footer: `Generated from ${p.store} IMS · ${p.title}`,
  emptyCellText: p.emptyCellText || 'No movement',
  types: TYPES,
  balanceRows: true,
  docTitle: p.title,
  // The shared print appends "-Calendar-<Mon-YYYY>.pdf" itself.
  fileStem: p.title.replace(/\s*Calendar$/, '').replace(/&/g, 'and').replace(/\s+/g, '-'),
});

export const previewImsCalendarPdf = (payload) => printPlanCalendar(optionsOf(payload));
export const downloadImsCalendarPdf = (payload) => downloadPlanCalendarPdf(optionsOf(payload));
