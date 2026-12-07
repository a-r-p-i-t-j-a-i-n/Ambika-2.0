import React, { useState, useMemo, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Dialog, DialogTitle, DialogContent, DialogActions, Button, TextField,
  Box, Typography, CircularProgress, Chip, Checkbox, Table, TableBody,
  TableCell, TableHead, TableRow, InputAdornment, Popover, MenuItem, IconButton, Tooltip,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import {
  Send, Search, CheckCircle2, XCircle, MailWarning, AlertTriangle, FileText, Download, Eye, Mail,
} from 'lucide-react';
import { useSnackbar } from 'notistack';
import {
  useGetPurchaseOrdersQuery,
  useBulkReleasePurchaseOrdersMutation,
  useGetPoReleasePreviewMutation,
  useGeneratePurchaseOrderPdfMutation,
} from '../../../store/api/procurementApi';
import { resolveFileUrl } from '../../../utils/fileUrl';
import { poDisplayNumber } from './poMeta';
import PurchaseOrderPdfPreview from './PurchaseOrderPdfPreview';
import PoItemsQuickViewDialog from './PoItemsQuickViewDialog';
import PurchaseOrderReleaseDialog from './PurchaseOrderReleaseDialog';
import PiRequiredSelect from './PiRequiredSelect';
import { PFMS, pfmsTableHeadSx } from '../pfmsTheme';

// Per-row PDF preview cell: last column, pinned to the table's right edge. The
// row's hover/selected tints are translucent, so the opaque cell repaints them.
const rowTint = (a) => (t) => `inset 1px 0 0 ${PFMS.line}, inset 0 0 0 100vmax ${alpha(t.palette.primary.main, a)}`;
const previewCellSx = {
  position: 'sticky', right: 0, zIndex: 1, width: 56, bgcolor: 'background.paper',
  boxShadow: `inset 1px 0 0 ${PFMS.line}`,
  '.MuiTableRow-hover:hover > &': { boxShadow: rowTint(0.04) },
  '.Mui-selected > &': { boxShadow: rowTint(0.08) },
  '.Mui-selected.MuiTableRow-hover:hover > &': { boxShadow: rowTint(0.12) },
};

// Each PO's email as set in its row's Preview (To / CC / BCC / subject /
// message), kept for this browser tab — closing Bulk Release by mistake
// doesn't lose them. Released POs drop out.
const DRAFTS_KEY = 'pfms.bulkReleaseEmails';
const loadDrafts = () => {
  try { return new Map(Object.entries(JSON.parse(sessionStorage.getItem(DRAFTS_KEY) || '{}'))); } catch { return new Map(); }
};
const storeDrafts = (map) => {
  try { sessionStorage.setItem(DRAFTS_KEY, JSON.stringify(Object.fromEntries(map))); } catch { /* storage full / off — kept in memory */ }
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const badEmails = (d) => [...(d.to || []), ...(d.cc || []), ...(d.bcc || [])].filter((e) => !EMAIL_RE.test(e));
// A row's To / CC / BCC and status: the server's (Vendor Master), or what was set in Preview.
const withDraft = (row, draft) => {
  if (!draft) return row;
  const emailStatus = row?.emailStatus === 'ALREADY_RELEASED' ? row.emailStatus
    : !draft.to?.length ? 'MISSING_RECIPIENT'
      : badEmails(draft).length ? 'INVALID_EMAIL' : 'READY';
  return { ...(row || {}), to: draft.to || [], cc: draft.cc || [], bcc: draft.bcc || [], emailStatus, edited: true };
};

const STATUS_META = {
  READY:              { label: 'Ready',             color: 'success', icon: CheckCircle2 },
  MISSING_RECIPIENT:  { label: 'Missing Recipient',  color: 'warning', icon: MailWarning },
  INVALID_EMAIL:      { label: 'Invalid Email',      color: 'warning', icon: AlertTriangle },
  ALREADY_RELEASED:   { label: 'Already Released',   color: 'default', icon: CheckCircle2 },
};

const EmailStatusBadge = ({ status, loading }) => {
  if (loading) return <Chip size="small" label="…" sx={{ fontWeight: 700 }} />;
  const meta = STATUS_META[status] || STATUS_META.MISSING_RECIPIENT;
  const Icon = meta.icon;
  return <Chip size="small" color={meta.color} variant="outlined" icon={<Icon size={13} />} label={meta.label} sx={{ fontWeight: 700 }} />;
};

// A "To/CC/BCC" table cell — click opens a Popover listing the addresses.
// When "To" is empty, the popover instead shows the Vendor Master diagnostic
// (what's configured vs. missing). onEdit opens the row's Preview to change them.
const RecipientCell = ({ label, emails, previewRow, vendorId, loading, onEdit }) => {
  const navigate = useNavigate();
  const [anchorEl, setAnchorEl] = useState(null);
  if (loading) return <Typography variant="body2" color="text.disabled">…</Typography>;

  const count = emails?.length || 0;
  const isTo = label === 'To';

  return (
    <>
      <Typography
        variant="body2"
        onClick={(e) => { e.stopPropagation(); setAnchorEl(e.currentTarget); }}
        sx={{
          cursor: 'pointer', fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: 0.5,
          color: count ? 'primary.main' : (isTo ? 'warning.main' : 'text.disabled'),
        }}
      >
        {count > 0
          ? `${count} Recipient${count > 1 ? 's' : ''}`
          : (isTo ? '⚠ No Recipient' : 'No Recipient')}
      </Typography>
      <Popover open={Boolean(anchorEl)} anchorEl={anchorEl} onClose={(e) => { e?.stopPropagation?.(); setAnchorEl(null); }}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }} onClick={(e) => e.stopPropagation()}>
        <Box sx={{ p: 2, minWidth: 240, maxWidth: 320 }}>
          {count > 0 ? (
            <>
              <Typography variant="caption" sx={{ fontWeight: 700, textTransform: 'uppercase', color: 'text.secondary' }}>
                {label}{previewRow?.edited ? ' · set in Preview' : ''}
              </Typography>
              {emails.map((e, i) => (
                <Typography key={i} variant="body2" sx={{ py: 0.25, wordBreak: 'break-all', color: EMAIL_RE.test(e) ? 'inherit' : 'error.main' }}>{e}</Typography>
              ))}
            </>
          ) : isTo ? (
            <>
              <Typography variant="caption" sx={{ fontWeight: 700, textTransform: 'uppercase', color: 'text.secondary' }}>
                {previewRow?.edited ? 'Set in Preview' : 'Vendor Master'}
              </Typography>
              <Typography variant="body2" sx={{ mt: 1 }}>To Emails — {previewRow?.to?.length ? previewRow.to.join(', ') : '—'}</Typography>
              <Typography variant="body2">CC Emails — {previewRow?.cc?.length ? previewRow.cc.join(', ') : '—'}</Typography>
              <Typography variant="body2">BCC Emails — {previewRow?.bcc?.length ? previewRow.bcc.join(', ') : '—'}</Typography>
              <Typography variant="caption" color="error.main" sx={{ display: 'block', mt: 1.5 }}>
                At least one To Email is required — add it in Preview, or in the Vendor Master.
              </Typography>
              <Button size="small" variant="outlined" sx={{ mt: 1.5 }}
                onClick={() => navigate(`/procurement/vendors/${vendorId}`)} disabled={!vendorId}>
                Edit Vendor
              </Button>
            </>
          ) : (
            <Typography variant="body2" color="text.secondary">No {label} recipients.</Typography>
          )}
          {onEdit ? (
            <Button size="small" variant={count || !isTo ? 'outlined' : 'contained'} startIcon={<Mail size={14} />}
              sx={{ mt: 1.5, ml: count || !isTo ? 0 : 1 }}
              onClick={() => { setAnchorEl(null); onEdit(); }}>
              {count ? `Change ${label} in Preview` : `Add ${label} in Preview`}
            </Button>
          ) : null}
        </Box>
      </Popover>
    </>
  );
};

/**
 * Bulk-release multiple approved, not-yet-released POs to their vendors in one
 * go (Step 1.4). Own scoped query, checkbox selection via a Set, a 'select'
 * phase and a 'result' phase showing the per-PO success/failure breakdown from
 * the backend. Adds a read-only recipient/subject/body preview (resolved from
 * Vendor Master) and a confirmation step before anything is actually sent —
 * the actual release call (`bulkRelease`) and its payload are unchanged.
 */
// presetIds: POs ticked on the PO list — the dialog opens with just those, selected.
const BulkReleasePoDialog = ({ open, onClose, presetIds = null }) => {
  const { enqueueSnackbar } = useSnackbar();

  const { data, isLoading, isFetching } = useGetPurchaseOrdersQuery(
    { approvalStatus: 'APPROVED', poStatus: 'APPROVED', releaseStatus: 'NOT_RELEASED', limit: 200, sort: '-poDate' },
    { skip: !open },
  );
  const eligible = data?.data || [];
  const eligibleIds = useMemo(() => eligible.map((po) => po._id), [eligible]);

  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState(() => new Set());
  // poId → the email set in that row's Preview (see DRAFTS_KEY).
  const [drafts, setDrafts] = useState(() => new Map());
  const [phase, setPhase] = useState('select'); // 'select' | 'result'
  const [result, setResult] = useState(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [previewPoId, setPreviewPoId] = useState('');
  const [itemsPo, setItemsPo] = useState(null); // row eye → item-details popup
  // Row "Preview email" → the single-PO release window (To / CC / body / attached PDF).
  const [emailPo, setEmailPo] = useState(null);
  // Opened with POs ticked on the list: show only those (a link shows every eligible PO).
  const [onlyPreset, setOnlyPreset] = useState(false);
  const presetKey = (presetIds || []).join(',');

  const [bulkRelease, { isLoading: releasing }] = useBulkReleasePurchaseOrdersMutation();
  const [fetchPreview, { isLoading: previewLoading }] = useGetPoReleasePreviewMutation();
  const [previewMap, setPreviewMap] = useState(() => new Map());

  // PO PDF preview/download — reuses the same on-demand generator as the PO
  // list/detail (POST /:id/pdf). Generated URLs are cached per PO while open.
  const [generatePoPdf] = useGeneratePurchaseOrderPdfMutation();
  const [pdfCache, setPdfCache] = useState(() => new Map());
  const [pdfBusy, setPdfBusy] = useState(''); // '' | 'preview' | 'download' | `row:<poId>`
  const [pdfPreviewPo, setPdfPreviewPo] = useState(null);
  const [pdfGenerated, setPdfGenerated] = useState(false);
  // Synchronous twin of pdfBusy: a double-click lands before the re-render that
  // disables the icons, so the state alone can't stop a second request.
  const pdfBusyRef = useRef(false);

  useEffect(() => {
    if (!open) return;
    setSearch('');
    setSelected(new Set(presetIds || []));
    setOnlyPreset(Boolean(presetIds?.length));
    setEmailPo(null);
    setDrafts(loadDrafts());
    setPhase('select');
    setResult(null);
    setConfirmOpen(false);
    setPreviewPoId('');
    setItemsPo(null);
    setPreviewMap(new Map());
    setPdfCache(new Map());
    setPdfPreviewPo(null);
    setPdfGenerated(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, presetKey]);

  // Resolve To/CC/BCC/subject for every eligible PO from the Vendor Master.
  useEffect(() => {
    if (!open || !eligibleIds.length) return;
    const t = setTimeout(async () => {
      try {
        const res = await fetchPreview({ poIds: eligibleIds }).unwrap();
        const payload = res?.data || {};
        setPreviewMap(new Map((payload.items || []).map((it) => [String(it.poId), it])));
      } catch { /* leave the table showing its loading state */ }
    }, 400);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, eligibleIds.join(',')]);

  // A row's Preview window was closed with changes → keep them for Release Selected.
  const saveDraft = (poId, draft) => {
    setDrafts((cur) => {
      const next = new Map(cur).set(String(poId), draft);
      storeDrafts(next);
      return next;
    });
    const po = eligible.find((p) => String(p._id) === String(poId));
    enqueueSnackbar(`${po ? poDisplayNumber(po) : 'PO'} — email saved for Bulk Release`, { variant: 'success' });
  };
  const dropDrafts = (ids) => setDrafts((cur) => {
    const next = new Map(cur);
    ids.forEach((id) => next.delete(String(id)));
    storeDrafts(next);
    return next;
  });
  const rowOf = (id) => withDraft(previewMap.get(String(id)), drafts.get(String(id)));

  // Default the Email Preview panel to the first selected PO whenever the
  // current previewed PO drops out of the selection.
  useEffect(() => {
    if (!selected.size) { setPreviewPoId(''); return; }
    if (!selected.has(previewPoId)) setPreviewPoId([...selected][0]);
  }, [selected, previewPoId]);

  const filtered = useMemo(() => {
    const preset = new Set(presetIds || []);
    const base = onlyPreset && preset.size ? eligible.filter((po) => preset.has(po._id)) : eligible;
    const q = search.trim().toLowerCase();
    if (!q) return base;
    return base.filter((po) => [poDisplayNumber(po), po.vendorName]
      .some((v) => String(v || '').toLowerCase().includes(q)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eligible, search, onlyPreset, presetKey]);

  const allSelected = filtered.length > 0 && filtered.every((po) => selected.has(po._id));
  const someSelected = filtered.some((po) => selected.has(po._id)) && !allSelected;

  const toggleOne = (id) => setSelected((cur) => {
    const next = new Set(cur);
    next.has(id) ? next.delete(id) : next.add(id);
    return next;
  });
  const toggleAll = () => setSelected((cur) => {
    const next = new Set(cur);
    if (allSelected) filtered.forEach((po) => next.delete(po._id));
    else filtered.forEach((po) => next.add(po._id));
    return next;
  });

  const selectedPreviewRows = [...selected].map(rowOf).filter(Boolean);
  const summary = {
    to: selectedPreviewRows.reduce((s, r) => s + r.to.length, 0),
    cc: selectedPreviewRows.reduce((s, r) => s + r.cc.length, 0),
    bcc: selectedPreviewRows.reduce((s, r) => s + r.bcc.length, 0),
    ready: selectedPreviewRows.filter((r) => r.emailStatus === 'READY').length,
    blocked: selectedPreviewRows.filter((r) => r.emailStatus !== 'READY').length,
  };

  const doRelease = async () => {
    // Only POs still waiting for release (one may have been released from its preview meanwhile).
    const poIds = [...selected].filter((id) => eligibleIds.includes(id));
    const emails = poIds.filter((id) => drafts.has(String(id))).map((id) => {
      const d = drafts.get(String(id));
      return { poId: id, to: d.to || [], cc: d.cc || [], bcc: d.bcc || [], subject: d.subject || '', message: d.message || '' };
    });
    // The server refuses the whole batch over one bad address — name the PO to fix first.
    const bad = emails.filter((e) => badEmails(e).length);
    if (bad.length) {
      const names = bad.map((e) => {
        const po = eligible.find((p) => p._id === e.poId);
        return `${po ? poDisplayNumber(po) : 'PO'} (${badEmails(e).join(', ')})`;
      });
      enqueueSnackbar(`Fix the email address in Preview first: ${names.join('; ')}`, { variant: 'error' });
      setConfirmOpen(false);
      return;
    }
    try {
      const res = await bulkRelease({ poIds, emails }).unwrap();
      dropDrafts((res?.data?.success || []).map((r) => r.poId));
      setResult(res?.data || null);
      setPhase('result');
      setConfirmOpen(false);
    } catch (err) {
      enqueueSnackbar(err?.data?.message || 'Bulk release failed', { variant: 'error' });
      setConfirmOpen(false);
    }
  };

  const handleReleaseClick = () => {
    if (!selected.size) { enqueueSnackbar('Select at least one PO', { variant: 'warning' }); return; }
    setConfirmOpen(true);
  };

  // Always renders a fresh PDF the first time a PO is previewed/downloaded while
  // the dialog is open: on an unreleased PO a stored poPdfUrl is only an earlier
  // preview (possibly from before draft edits), and release() regenerates it anyway.
  const ensurePdf = async (po) => {
    const cached = pdfCache.get(po._id);
    if (cached) return cached;
    setPdfGenerated(true);
    const res = await generatePoPdf({ id: po._id }).unwrap();
    const info = { poPdfUrl: res?.data?.poPdfUrl, poPdfFileName: res?.data?.poPdfFileName };
    if (!info.poPdfUrl) throw new Error('PDF was not generated');
    setPdfCache((cur) => new Map(cur).set(po._id, info));
    return info;
  };

  // Read-only: only renders/stores the PDF — never touches selection, email or release.
  const openPdfPreview = async (po, busyKey) => {
    if (pdfBusyRef.current) return;
    pdfBusyRef.current = true;
    setPdfBusy(busyKey);
    try {
      const info = await ensurePdf(po);
      setPdfPreviewPo({ ...po, poNumber: poDisplayNumber(po), ...info });
    } catch (err) {
      enqueueSnackbar(`${poDisplayNumber(po)}: ${err?.data?.message || err?.message || 'Failed to generate PDF'}`, { variant: 'error' });
    } finally { pdfBusyRef.current = false; setPdfBusy(''); }
  };

  // Header button targets the PO shown in the Email Preview panel (the first selected,
  // or the one picked in its "Previewing" dropdown when several are selected).
  const handlePreviewPdf = () => {
    const po = eligible.find((p) => p._id === previewPoId);
    if (!po) { enqueueSnackbar('Select a PO to preview its PDF', { variant: 'warning' }); return; }
    openPdfPreview(po, 'preview');
  };

  // Fetch as a blob so the filename sticks; fall back to opening the URL in a
  // new tab if the signed file host blocks the cross-origin fetch.
  const saveFile = async (url, fileName) => {
    try {
      const resp = await fetch(url);
      if (!resp.ok) throw new Error(String(resp.status));
      const blobUrl = URL.createObjectURL(await resp.blob());
      const a = document.createElement('a');
      a.href = blobUrl; a.download = fileName;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
    } catch {
      window.open(url, '_blank', 'noopener');
    }
  };

  // Downloads every selected PO's PDF, one file each.
  const handleDownloadPdf = async () => {
    const pos = eligible.filter((p) => selected.has(p._id));
    if (!pos.length) { enqueueSnackbar('Select at least one PO', { variant: 'warning' }); return; }
    if (pdfBusyRef.current) return;
    pdfBusyRef.current = true;
    setPdfBusy('download');
    let failed = 0;
    for (const po of pos) {
      try {
        const info = await ensurePdf(po);
        await saveFile(resolveFileUrl(info.poPdfUrl), info.poPdfFileName || `${poDisplayNumber(po)}.pdf`);
      } catch { failed += 1; }
    }
    pdfBusyRef.current = false;
    setPdfBusy('');
    if (failed) enqueueSnackbar(`${failed} of ${pos.length} PDF(s) could not be generated`, { variant: 'error' });
    else if (pos.length > 1) enqueueSnackbar(`Downloaded ${pos.length} PO PDFs`, { variant: 'success' });
  };

  // Generating a PDF invalidates the PO list, so this query refetches after
  // each first preview — keep the table (and its scroll position) in place for
  // that background refresh instead of swapping it for a spinner.
  const loading = isLoading || (isFetching && !pdfGenerated);

  return (
    <>
      <Dialog open={open} onClose={() => onClose?.(phase === 'result')} maxWidth="lg" fullWidth
        PaperProps={{ sx: { height: '92vh', display: 'flex', flexDirection: 'column' } }}>
        <DialogTitle sx={{ fontWeight: 800, display: 'flex', alignItems: 'center', gap: 1 }}>
          {phase === 'result' ? <CheckCircle2 size={20} color="#16a34a" /> : <Send size={20} />}
          {phase === 'result' ? 'Bulk Release Result' : 'Bulk Release PO'}
          <Chip size="small" color={phase === 'result' ? 'success' : 'default'}
            label={phase === 'result' ? `${result?.released || 0} released` : `${filtered.length} eligible`}
            sx={{ ml: 1, fontWeight: 700 }} />
          {phase === 'select' && (
            <Box sx={{ ml: 'auto', display: 'flex', gap: 1, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
              <Button size="small" variant="outlined"
                startIcon={pdfBusy === 'preview' ? <CircularProgress size={14} /> : <FileText size={15} />}
                onClick={handlePreviewPdf} disabled={!selected.size || Boolean(pdfBusy) || releasing}
                title={selected.size > 1 ? "Previews the first selected PO — use a row's Preview for any other" : undefined}>
                Preview PDF
              </Button>
              <Button size="small" variant="outlined"
                startIcon={pdfBusy === 'download' ? <CircularProgress size={14} /> : <Download size={15} />}
                onClick={handleDownloadPdf} disabled={!selected.size || Boolean(pdfBusy) || releasing}>
                {selected.size > 1 ? `Download PDFs (${selected.size})` : 'Download PDF'}
              </Button>
            </Box>
          )}
        </DialogTitle>

        <DialogContent dividers sx={{ p: 0, flexGrow: 1, display: 'flex', flexDirection: 'column' }}>
          {phase === 'result' ? (
            <Box sx={{ flexGrow: 1, overflow: 'auto', p: 2.5 }}>
              <Typography variant="body1" sx={{ fontWeight: 700, mb: 2 }}>
                {result?.released || 0} of {result?.total || 0} PO(s) released successfully
                {result?.failedCount ? `, ${result.failedCount} failed` : ''}.
              </Typography>

              {result?.success?.length > 0 && (
                <Box sx={{ mb: 3 }}>
                  <Typography variant="caption" sx={{ fontWeight: 700, color: 'success.main', textTransform: 'uppercase' }}>
                    Released ({result.success.length})
                  </Typography>
                  <Table size="small" sx={{ mt: 0.5 }}>
                    <TableHead>
                      <TableRow>
                        <TableCell sx={{ fontWeight: 700 }}>PO No</TableCell>
                        <TableCell sx={{ fontWeight: 700 }}>Vendor</TableCell>
                        <TableCell sx={{ fontWeight: 700 }}>Emailed To</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {result.success.map((r) => (
                        <TableRow key={r.poId}>
                          <TableCell><Typography variant="body2" fontWeight={700} color="primary.main">{r.poNumber}</Typography></TableCell>
                          <TableCell>{r.vendorName || '—'}</TableCell>
                          <TableCell>{r.email || '—'}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </Box>
              )}

              {result?.failed?.length > 0 && (
                <Box>
                  <Typography variant="caption" sx={{ fontWeight: 700, color: 'error.main', textTransform: 'uppercase' }}>
                    Failed ({result.failed.length})
                  </Typography>
                  <Table size="small" sx={{ mt: 0.5 }}>
                    <TableHead>
                      <TableRow>
                        <TableCell sx={{ fontWeight: 700 }}>PO No</TableCell>
                        <TableCell sx={{ fontWeight: 700 }}>Reason</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {result.failed.map((r, i) => (
                        <TableRow key={r.poId || i}>
                          <TableCell><Typography variant="body2" fontWeight={700}>{r.poNumber || '—'}</Typography></TableCell>
                          <TableCell>
                            <Chip size="small" color="error" variant="outlined" icon={<XCircle size={13} />}
                              label={r.reason} sx={{ fontWeight: 600 }} />
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </Box>
              )}
            </Box>
          ) : (
          <>
            {/* Toolbar */}
            <Box sx={{ p: 2, display: 'flex', gap: 1.5, flexWrap: 'wrap', alignItems: 'center', borderBottom: '1px solid', borderColor: 'divider' }}>
              <TextField size="small" placeholder="Search by PO / vendor…" value={search}
                onChange={(e) => setSearch(e.target.value)} sx={{ width: { xs: '100%', sm: 300 } }}
                InputProps={{ startAdornment: <InputAdornment position="start"><Search size={16} color="#94a3b8" /></InputAdornment> }} />
              {presetIds?.length ? (
                <Button size="small" onClick={() => setOnlyPreset((v) => !v)} data-testid="bulk-release-show-all">
                  {onlyPreset ? 'Show every PO waiting for release' : 'Show only the POs I ticked'}
                </Button>
              ) : null}
              <Box sx={{ flexGrow: 1 }} />
              <Chip color="primary" variant="outlined" label={`${selected.size} selected`} sx={{ fontWeight: 700 }} />
            </Box>

            {/* Table — the min height stops it collapsing to nothing when the
                sections below fill a short (phone) dialog; the content scrolls instead. */}
            <Box sx={{ flexGrow: 1, overflow: 'auto', minHeight: { xs: 260, sm: 140 } }}>
              {loading ? (
                <Box sx={{ display: 'grid', placeItems: 'center', py: 8 }}><CircularProgress /></Box>
              ) : (
                <Table size="small" stickyHeader>
                  <TableHead>
                    <TableRow>
                      <TableCell padding="checkbox" sx={pfmsTableHeadSx}>
                        <Checkbox indeterminate={someSelected} checked={allSelected} onChange={toggleAll} />
                      </TableCell>
                      <TableCell sx={pfmsTableHeadSx}>PO Number</TableCell>
                      <TableCell sx={pfmsTableHeadSx}>Vendor</TableCell>
                      <TableCell sx={pfmsTableHeadSx}>To</TableCell>
                      <TableCell sx={pfmsTableHeadSx}>CC</TableCell>
                      <TableCell sx={pfmsTableHeadSx}>BCC</TableCell>
                      <TableCell sx={pfmsTableHeadSx}>Email Status</TableCell>
                      <TableCell sx={pfmsTableHeadSx}>PI Required</TableCell>
                      <TableCell sx={{ ...previewCellSx, ...pfmsTableHeadSx, zIndex: 3 }} align="right">Preview</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {filtered.length === 0 && (
                      <TableRow><TableCell colSpan={9}>
                        <Typography variant="body2" color="text.secondary" sx={{ textAlign: 'center', py: 4 }}>
                          No POs are eligible for release (must be Approved and not yet released).
                        </Typography>
                      </TableCell></TableRow>
                    )}
                    {filtered.map((po) => {
                      const row = rowOf(po._id);
                      const rowLoading = previewLoading && !row;
                      const editEmail = () => setEmailPo(po);
                      return (
                        <TableRow key={po._id} hover selected={selected.has(po._id)} onClick={() => toggleOne(po._id)} sx={{ cursor: 'pointer' }}>
                          <TableCell padding="checkbox" onClick={(e) => e.stopPropagation()}>
                            <Checkbox checked={selected.has(po._id)} onChange={() => toggleOne(po._id)} />
                          </TableCell>
                          <TableCell>
                            <Typography variant="body2" fontWeight={700} color="primary.main" sx={{ whiteSpace: 'nowrap' }}>{poDisplayNumber(po)}</Typography>
                          </TableCell>
                          <TableCell>{po.vendorName || '—'}</TableCell>
                          <TableCell><RecipientCell label="To" emails={row?.to} previewRow={row} vendorId={po.vendorId} loading={rowLoading} onEdit={editEmail} /></TableCell>
                          <TableCell><RecipientCell label="CC" emails={row?.cc} previewRow={row} vendorId={po.vendorId} loading={rowLoading} onEdit={editEmail} /></TableCell>
                          <TableCell><RecipientCell label="BCC" emails={row?.bcc} previewRow={row} vendorId={po.vendorId} loading={rowLoading} onEdit={editEmail} /></TableCell>
                          <TableCell><EmailStatusBadge status={row?.emailStatus} loading={rowLoading} /></TableCell>
                          <TableCell onClick={(e) => e.stopPropagation()}><PiRequiredSelect po={po} width={84} /></TableCell>
                          {/* This row's item details, no selection needed — last in the row and
                              pinned right so it stays on screen when the table scrolls sideways. */}
                          <TableCell align="right" sx={{ ...previewCellSx, whiteSpace: 'nowrap' }}>
                            <Tooltip placement="left"
                              title={row?.edited
                                ? 'Email changed in Preview — Release Selected sends it as saved. Click to check or change it.'
                                : 'Preview the email — To, CC, BCC, message and the attached PO PDF. Changes are kept when you close it.'}>
                              <span onClick={(e) => e.stopPropagation()} style={{ display: 'inline-flex', marginRight: 6 }}>
                                <Button size="small" variant={row?.edited ? 'contained' : 'outlined'} disableElevation
                                  color={row?.edited ? 'success' : 'primary'}
                                  startIcon={row?.edited ? <CheckCircle2 size={14} /> : <Mail size={14} />}
                                  aria-label={`Preview the release email for ${poDisplayNumber(po)}`}
                                  data-testid="bulk-release-row-email" disabled={releasing}
                                  onClick={editEmail}
                                  sx={{ py: 0.25, minHeight: 30, minWidth: 92, fontSize: '0.72rem', fontWeight: 700 }}>
                                  {row?.edited ? 'Edited' : 'Preview'}
                                </Button>
                              </span>
                            </Tooltip>
                            {/* The span takes the click when the button is disabled, so it must
                                not bubble to the row (which toggles the checkbox). Tooltip to the
                                left: closing the popup returns focus to this icon, and a tooltip
                                below it would cover the next row's icon. */}
                            <Tooltip title="View Item Details" placement="left">
                              <span onClick={(e) => e.stopPropagation()} style={{ display: 'inline-flex' }}>
                                <IconButton size="small" aria-label={`View item details for ${poDisplayNumber(po)}`}
                                  data-testid="bulk-release-row-preview" data-po-id={po._id}
                                  disabled={releasing}
                                  onClick={() => setItemsPo(po)}
                                  sx={(t) => ({
                                    width: 30, height: 30, borderRadius: '6px', color: 'primary.main',
                                    bgcolor: alpha(t.palette.primary.main, 0.08), border: `1px solid ${alpha(t.palette.primary.main, 0.3)}`,
                                    '&:hover': { bgcolor: alpha(t.palette.primary.main, 0.16) },
                                  })}>
                                  <Eye size={16} strokeWidth={2.2} />
                                </IconButton>
                              </span>
                            </Tooltip>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              )}
            </Box>

            {/* Selection summary */}
            <Box sx={{ p: 2, borderTop: '1px solid', borderColor: 'divider', display: 'flex', gap: 3, flexWrap: 'wrap', bgcolor: PFMS.surfaceAlt }}>
              <Box><Typography variant="caption" color="text.secondary">Selected POs</Typography><Typography sx={{ fontWeight: 800 }}>{selected.size}</Typography></Box>
              <Box><Typography variant="caption" color="text.secondary">Recipients — To</Typography><Typography sx={{ fontWeight: 800 }}>{summary.to}</Typography></Box>
              <Box><Typography variant="caption" color="text.secondary">CC</Typography><Typography sx={{ fontWeight: 800 }}>{summary.cc}</Typography></Box>
              <Box><Typography variant="caption" color="text.secondary">BCC</Typography><Typography sx={{ fontWeight: 800 }}>{summary.bcc}</Typography></Box>
              <Box><Typography variant="caption" color="text.secondary">Attachments</Typography><Typography sx={{ fontWeight: 800 }}>{selected.size} PDF{selected.size === 1 ? '' : 's'}</Typography></Box>
              <Box><Typography variant="caption" color="success.main">Ready</Typography><Typography sx={{ fontWeight: 800, color: 'success.main' }}>{summary.ready}</Typography></Box>
              <Box><Typography variant="caption" color="warning.main">Blocked</Typography><Typography sx={{ fontWeight: 800, color: 'warning.main' }}>{summary.blocked}</Typography></Box>
            </Box>
          </>
          )}
        </DialogContent>

        <DialogActions sx={{ p: 2, gap: 1, justifyContent: 'space-between' }}>
          {phase === 'result' ? (
            <>
              <Typography variant="body2" color="text.secondary">Release list refreshed automatically.</Typography>
              <Button variant="contained" onClick={() => onClose?.(true)}>Close</Button>
            </>
          ) : (
            <>
              <Typography variant="body2" color="text.secondary">{selected.size} PO(s) selected</Typography>
              <Box sx={{ display: 'flex', gap: 1 }}>
                <Button onClick={() => onClose?.(false)} disabled={releasing}>Cancel</Button>
                <Button variant="contained" color="success"
                  startIcon={<Send size={16} />}
                  onClick={handleReleaseClick} disabled={releasing || selected.size === 0}>
                  Release Selected
                </Button>
              </Box>
            </>
          )}
        </DialogActions>
      </Dialog>

      <PurchaseOrderPdfPreview open={Boolean(pdfPreviewPo)} po={pdfPreviewPo} onClose={() => setPdfPreviewPo(null)} />
      <PoItemsQuickViewDialog po={itemsPo} onClose={() => setItemsPo(null)} />
      <PurchaseOrderReleaseDialog open={Boolean(emailPo)} po={emailPo} onClose={() => setEmailPo(null)}
        draft={emailPo ? drafts.get(String(emailPo._id)) : undefined} onSaveDraft={saveDraft} />

      {/* Confirmation before anything is actually sent */}
      <Dialog open={confirmOpen} onClose={() => setConfirmOpen(false)} maxWidth="xs" fullWidth>
        <DialogTitle sx={{ fontWeight: 800 }}>Confirm Release</DialogTitle>
        <DialogContent dividers>
          <Typography variant="body2" sx={{ mb: 2 }}>
            You are about to send <b>{selected.size}</b> Purchase Order{selected.size === 1 ? '' : 's'}.
          </Typography>
          <Box sx={{ display: 'flex', gap: 3, mb: 2 }}>
            <Box><Typography variant="caption" color="text.secondary">To</Typography><Typography sx={{ fontWeight: 800 }}>{summary.to}</Typography></Box>
            <Box><Typography variant="caption" color="text.secondary">CC</Typography><Typography sx={{ fontWeight: 800 }}>{summary.cc}</Typography></Box>
            <Box><Typography variant="caption" color="text.secondary">BCC</Typography><Typography sx={{ fontWeight: 800 }}>{summary.bcc}</Typography></Box>
          </Box>
          <Typography variant="body2" color="text.secondary">
            Attachments: {selected.size} Purchase Order PDF{selected.size === 1 ? '' : 's'}
          </Typography>
          {summary.blocked > 0 && (
            <Typography variant="caption" color="warning.main" sx={{ display: 'block', mt: 1.5 }}>
              ⚠ {summary.blocked} of these have no recipient or an invalid email and will fail.
            </Typography>
          )}
        </DialogContent>
        <DialogActions sx={{ p: 2, gap: 1 }}>
          <Button onClick={() => setConfirmOpen(false)} disabled={releasing}>Cancel</Button>
          <Button variant="contained" color="success"
            startIcon={releasing ? <CircularProgress size={16} color="inherit" /> : <Send size={16} />}
            onClick={doRelease} disabled={releasing}>
            Send Emails
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
};

export default BulkReleasePoDialog;
