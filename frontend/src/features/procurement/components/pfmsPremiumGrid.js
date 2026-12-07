import { PFMS } from '../pfmsTheme';

/**
 * The premium Purchase FMS table look — light, mild colour coding:
 *   · a soft tinted header with small uppercase titles;
 *   · quiet zebra rows, a light blue hover;
 *   · a thin coloured edge on the left of each row for its status
 *     (getRowClassName → pfmsRowTone(tone)), and a faint rose tint for an
 *     overdue row (its step not done and the planned time passed).
 * Display only — merge into a DataGrid's sx:  sx={[…, pfmsPremiumGridSx]}.
 * PfmsRowLegend.jsx explains the colours above the table.
 */
export const ROW_TONES = {
  amber: { edge: '#fbbf24', dot: '#f59e0b', label: 'Pending' },
  green: { edge: '#6ee7b7', dot: '#10b981', label: 'Approved' },
  red: { edge: '#fca5a5', dot: '#ef4444', label: 'Rejected' },
  slate: { edge: '#cbd5e1', dot: '#94a3b8', label: 'Draft' },
  blue: { edge: '#93c5fd', dot: '#3b82f6', label: 'In progress' },
  violet: { edge: '#c4b5fd', dot: '#8b5cf6', label: 'On hold' },
};
export const OVERDUE_TONE = { edge: '#f87171', tint: '#fff6f6', tintHover: '#ffeded', dot: '#ef4444' };

/** className for a row: its tone, plus "is-overdue" when overdue. */
export const pfmsRowClassName = (tone, overdue = false) =>
  [tone && ROW_TONES[tone] ? `pfms-tone-${tone}` : '', overdue ? 'pfms-row-overdue' : ''].filter(Boolean).join(' ');

const EDGE = (color) => ({ boxShadow: `inset 3px 0 0 ${color}` });

export const pfmsPremiumGridSx = {
  border: 0,
  '& .MuiDataGrid-columnHeaders': {
    background: 'linear-gradient(180deg, #f7f9fd 0%, #f2f5fb 100%)',
    borderBottom: `1px solid ${PFMS.line}`,
  },
  '& .MuiDataGrid-columnHeader': { background: 'transparent' },
  '& .MuiDataGrid-columnHeaderTitle': {
    fontSize: '0.68rem', fontWeight: 800, letterSpacing: '0.06em', textTransform: 'uppercase', color: '#475569',
  },
  '& .MuiDataGrid-columnSeparator': { color: '#e6ebf3' },
  '& .MuiDataGrid-cell': {
    display: 'flex', alignItems: 'center', py: 0.75,
    borderBottom: `1px solid ${PFMS.lineSoft}`, borderTop: 0,
  },
  '& .MuiDataGrid-row': { transition: 'background-color 0.12s' },
  '& .MuiDataGrid-row:nth-of-type(even)': { bgcolor: '#fbfcfe' },
  '& .MuiDataGrid-row:hover': { bgcolor: '#f4f8ff' },
  '& .MuiDataGrid-row.Mui-selected, & .MuiDataGrid-row.Mui-selected:hover': { bgcolor: '#eef4ff' },
  // Status edge: a thin inset line on the row's left (cells are transparent).
  ...Object.fromEntries(Object.entries(ROW_TONES).map(([k, t]) => [
    `& .MuiDataGrid-row.pfms-tone-${k}`, EDGE(t.edge),
  ])),
  // Overdue wins: rose edge and a faint rose tint.
  '& .MuiDataGrid-row.pfms-row-overdue:hover': { bgcolor: OVERDUE_TONE.tintHover },
  '& .MuiDataGrid-row.pfms-row-overdue': { bgcolor: OVERDUE_TONE.tint, ...EDGE(OVERDUE_TONE.edge) },
  '& .MuiDataGrid-footerContainer': { borderTop: `1px solid ${PFMS.line}`, bgcolor: '#fbfcfe' },
};
