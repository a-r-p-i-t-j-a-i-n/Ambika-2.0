import React from 'react';
import { Box, Typography, Table, TableHead, TableRow, TableCell, TableBody, Chip } from '@mui/material';
import { fmtINR, fmtDate, VoucherStatusChip } from './voucherMeta';
import { fmtAdjustment } from '../vendor-invoices/invoiceRoundOff';
import { PFMS } from '../pfmsTheme';

/**
 * Read-only "everything on the voucher" panel of the Step 1.11 review screen —
 * vendor, PO, GRN, invoice, item lines, calculations, deductions and the net
 * payable. Display only: it never changes the voucher. `voucher` is the stored
 * voucher; `invoice` the vendor invoice it was prepared from (item lines of a
 * PO voucher live there — a Direct Purchase voucher carries its own).
 */
const Tile = ({ label, children, wide }) => (
  <Box sx={{ minWidth: 0, gridColumn: wide ? '1 / -1' : undefined }}>
    <Typography sx={{ fontSize: '0.68rem', fontWeight: 700, letterSpacing: '0.04em', textTransform: 'uppercase', color: PFMS.faint }}>{label}</Typography>
    <Typography component="div" sx={{ fontSize: '0.86rem', fontWeight: 600, color: PFMS.ink, overflowWrap: 'anywhere' }}>{children || '—'}</Typography>
  </Box>
);

const Section = ({ title, children, testId }) => (
  <Box data-testid={testId} sx={{ border: `1px solid ${PFMS.line}`, borderRadius: '8px', bgcolor: '#fff', overflow: 'hidden' }}>
    <Box sx={{ px: 1.5, py: 0.75, bgcolor: PFMS.surfaceAlt, borderBottom: `1px solid ${PFMS.line}` }}>
      <Typography sx={{ fontWeight: 800, fontSize: '0.8rem', color: PFMS.ink }}>{title}</Typography>
    </Box>
    <Box sx={{ p: 1.5 }}>{children}</Box>
  </Box>
);

const grid = { display: 'grid', gridTemplateColumns: { xs: 'repeat(2, 1fr)', md: 'repeat(4, 1fr)' }, gap: 1.5 };
const cellSx = { fontSize: '0.78rem', py: 0.75 };

const Row = ({ label, value, strong, minus, testId }) => (
  <Box data-testid={testId} sx={{ display: 'flex', justifyContent: 'space-between', gap: 2, py: 0.5, fontWeight: strong ? 800 : 500, borderTop: strong ? `1px solid ${PFMS.line}` : 0, mt: strong ? 0.5 : 0, pt: strong ? 1 : 0.5 }}>
    <Typography sx={{ fontSize: strong ? '0.92rem' : '0.84rem', fontWeight: 'inherit', color: strong ? PFMS.ink : PFMS.sub }}>{label}{minus ? ' (−)' : ''}</Typography>
    <Typography sx={{ fontSize: strong ? '0.98rem' : '0.84rem', fontWeight: 'inherit', color: strong ? '#b45309' : PFMS.ink }}>{value}</Typography>
  </Box>
);

const VoucherReviewDetails = ({ voucher: v, invoice: inv }) => {
  if (!v) return null;
  const isDirect = v.voucherType === 'DIRECT_PURCHASE';
  const lines = isDirect ? (v.items || []) : (inv?.items || []);
  const grns = (v.grnNumbers?.length ? v.grnNumbers : inv?.grnNumbers) || [];
  const invoiceNo = v.invoiceNumber || inv?.invoiceNumber;
  const invoiceDate = v.invoiceDate || inv?.invoiceDate;
  const num = (x) => Number(x) || 0;

  // Calculations: the invoice's own breakdown (taxable + GST), else the voucher's.
  const src = isDirect ? v : { ...inv, ...v };
  const taxable = num(isDirect ? v.taxableAmount : (inv?.taxableAmount ?? v.taxableAmount));
  const gst = num(isDirect ? v.taxAmount : (inv?.gstAmount ?? v.taxAmount));
  const round = num(v.roundOffAmount ?? inv?.roundOffAmount);
  const invoiceAmount = num(isDirect ? v.grossAmount : (v.invoiceAmount ?? inv?.invoiceAmount));
  const tds = num(src.tdsAmount);
  const other = num(inv?.otherCharges);
  const net = v.netPayableAmount ?? inv?.netPayableAmount;

  return (
    <Box data-testid="voucher-review-details" sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
      <Section title="Voucher, vendor & linkage" testId="review-linkage">
        <Box sx={grid}>
          <Tile label="Voucher No">{v.voucherNumber}</Tile>
          <Tile label="Voucher Date">{fmtDate(v.voucherDate)}</Tile>
          <Tile label="Status"><VoucherStatusChip status={v.voucherStatus} /></Tile>
          <Tile label="Payment Terms">{v.paymentTerms || inv?.paymentTerms}</Tile>
          <Tile label="Vendor" wide>{v.vendorName || inv?.vendorName}</Tile>
          {!isDirect && <Tile label="Purchase Order">{v.poNumber || inv?.poNumber}</Tile>}
          {!isDirect && <Tile label={`GRN${grns.length > 1 ? 's' : ''}`}>{grns.join(', ')}</Tile>}
          <Tile label="Vendor Invoice No">{invoiceNo}</Tile>
          <Tile label="Invoice Date">{fmtDate(invoiceDate)}</Tile>
          <Tile label="Due Date">{fmtDate(v.dueDate)}</Tile>
          {isDirect && <Tile label="Type"><Chip size="small" label="Direct Purchase — no Indent / PO / GRN" sx={{ fontWeight: 700 }} /></Tile>}
          {v.remarks ? <Tile label="Remarks" wide>{v.remarks}</Tile> : null}
        </Box>
      </Section>

      <Section title={`Item details (${lines.length})`} testId="review-items">
        {lines.length ? (
          <Box sx={{ overflowX: 'auto', border: `1px solid ${PFMS.line}`, borderRadius: '8px' }}>
            <Table size="small" sx={{ minWidth: 760 }}>
              <TableHead>
                <TableRow>
                  {['#', 'Item', 'SKU', ...(isDirect ? [] : ['GRN']), 'Qty', 'Unit', 'Rate', 'GST %', 'Tax', 'Line Total'].map((h, i, a) => (
                    <TableCell key={h} sx={{ ...cellSx, fontWeight: 700 }} align={i >= a.length - 6 && h !== 'Unit' ? 'right' : 'left'}>{h}</TableCell>
                  ))}
                </TableRow>
              </TableHead>
              <TableBody>
                {lines.map((it, i) => {
                  const qty = isDirect ? it.quantity : it.invoiceQty;
                  const tax = isDirect ? it.taxAmount : it.gstAmount;
                  const total = isDirect ? it.lineTotal : it.totalAmount;
                  return (
                    <TableRow key={it._id || i}>
                      <TableCell sx={cellSx}>{i + 1}</TableCell>
                      <TableCell sx={{ ...cellSx, fontWeight: 600 }}>{it.itemName || '—'}</TableCell>
                      <TableCell sx={cellSx}>{it.skuCode || '—'}</TableCell>
                      {!isDirect && <TableCell sx={cellSx}>{it.grnNumber || '—'}</TableCell>}
                      <TableCell sx={cellSx} align="right">{qty ?? '—'}</TableCell>
                      <TableCell sx={cellSx}>{it.unit || '—'}</TableCell>
                      <TableCell sx={cellSx} align="right">{fmtINR(it.rate)}</TableCell>
                      <TableCell sx={cellSx} align="right">{it.gstRate ?? '—'}</TableCell>
                      <TableCell sx={cellSx} align="right">{fmtINR(tax)}</TableCell>
                      <TableCell sx={{ ...cellSx, fontWeight: 700 }} align="right">{fmtINR(total)}</TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </Box>
        ) : <Typography sx={{ fontSize: '0.84rem', color: PFMS.sub }}>No item lines on file for this voucher.</Typography>}
      </Section>

      <Section title="Calculations, deductions & net payable" testId="review-calculations">
        <Box sx={{ maxWidth: 460, ml: { md: 'auto' } }}>
          <Row label="Taxable value" value={fmtINR(taxable)} />
          <Row label="GST / tax" value={fmtINR(gst)} />
          {other !== 0 && <Row label="Other charges" value={fmtINR(other)} />}
          {round !== 0 && <Row label="Round off (incl.)" value={fmtAdjustment(round)} />}
          <Row label="Invoice amount" value={fmtINR(invoiceAmount)} />
          <Row label="Advance paid" minus value={fmtINR(v.advancePaid ?? inv?.advancePaid)} />
          <Row label="Debit note" minus value={fmtINR(v.debitNoteAmount ?? inv?.debitNoteAmount)} />
          {tds !== 0 && <Row label="TDS" minus value={fmtINR(tds)} />}
          <Row strong label="Net payable" value={fmtINR(net)} testId="review-net-payable" />
        </Box>
      </Section>
    </Box>
  );
};

export default VoucherReviewDetails;
