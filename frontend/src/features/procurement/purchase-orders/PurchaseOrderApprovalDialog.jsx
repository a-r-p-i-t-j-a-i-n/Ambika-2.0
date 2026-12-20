import React, { useEffect, useState } from "react";
import {
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Button,
  TextField,
  Box,
  Typography,
  CircularProgress,
  Alert,
  Stack,
  Chip,
  IconButton,
  Tooltip,
} from "@mui/material";
import { alpha } from "@mui/material/styles";
import {
  CheckCircle2,
  XCircle,
  X,
  Building2,
  ClipboardCheck,
  FileText,
  ExternalLink,
  Download,
  RefreshCw,
  AlertTriangle,
  Stamp,
} from "lucide-react";
import { useSelector } from "react-redux";
import { useSnackbar } from "notistack";
import {
  useApprovePurchaseOrderMutation,
  useReviewSignPurchaseOrderMutation,
  useGetPurchaseOrderQuery,
  useApprovalPreviewPurchaseOrderPdfMutation,
} from "../../../store/api/procurementApi";
import { fmtINR, fmtDate, poDisplayNumber } from "./poMeta";
import { PO_FORMAT_LABEL } from "./poTerms";
import MdSignatureStampDialog from "../approvals/MdSignatureStampDialog";
import { isMdUser } from "../approvals/mdApprovalMeta";
import usePermission from "../../../hooks/usePermission";
import useSigningLocation from "../approvals/signingLocation/useSigningLocation";
import SigningLocationPreview from "../approvals/signingLocation/SigningLocationPreview";

/**
 * Review and approve / reject a draft Vendor PO (Step 1.4A).
 * Everything the approver needs on one screen: the PO's vendor, terms, items
 * and totals on the left, its PDF on the right, the decision at the bottom.
 * The PDF is the saved PO as approving it will print it — with the default
 * signature and stamp — so the approver reviews the final document. The server
 * signs that preview only for someone who may decide the PO; nothing is stored.
 */

const LINE = "#e2e8f0";
const INK = "#0f172a";
const SUB = "#64748b";
const BLUE = "#1d4ed8";

// An RTK Query error as one sentence. A request that never reached the server
// (backend restarting / down) has no message of its own.
const errorText = (err, fallback) =>
  err?.data?.message ||
  (err?.status === "FETCH_ERROR"
    ? "The server could not be reached — it may be restarting"
    : err?.message || err?.error || fallback);
const qty = (n) =>
  Number(n || 0).toLocaleString("en-IN", { maximumFractionDigits: 3 });

const Fact = ({ label, value }) => (
  <Box sx={{ minWidth: 0 }}>
    <Typography
      sx={{
        fontSize: "0.68rem",
        fontWeight: 700,
        color: SUB,
        textTransform: "uppercase",
        letterSpacing: "0.03em",
      }}
    >
      {label}
    </Typography>
    <Typography
      sx={{
        fontSize: "0.84rem",
        fontWeight: 700,
        color: INK,
        wordBreak: "break-word",
      }}
    >
      {value || "—"}
    </Typography>
  </Box>
);

const Section = ({ title, children, right }) => (
  <Box
    sx={{
      p: 1.75,
      borderRadius: 2,
      bgcolor: "#fff",
      border: `1px solid ${LINE}`,
    }}
  >
    <Stack
      direction="row"
      alignItems="center"
      justifyContent="space-between"
      sx={{ mb: 1.25 }}
    >
      <Typography sx={{ fontSize: "0.8rem", fontWeight: 800, color: INK }}>
        {title}
      </Typography>
      {right}
    </Stack>
    {children}
  </Box>
);

const ItemRow = ({ it, jsl, first }) => {
  const name = jsl
    ? [it.grade, it.width && `${it.width} mm`, it.finish]
        .filter(Boolean)
        .join(" · ") || it.itemName
    : it.itemName;
  const amount = jsl ? it.value : it.totalAmount || it.taxableAmount;
  const rateChange = ["PENDING", "REJECTED"].includes(it.rateChangeStatus);
  return (
    <Box sx={{ py: 1.1, borderTop: first ? "none" : `1px solid ${LINE}` }}>
      <Stack direction="row" spacing={1.5} alignItems="flex-start">
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography
            sx={{
              fontSize: "0.84rem",
              fontWeight: 700,
              color: INK,
              lineHeight: 1.35,
            }}
          >
            {name || "—"}
          </Typography>
          <Typography sx={{ fontSize: "0.72rem", color: SUB }}>
            {[
              it.indentItemDisplayNumber,
              it.skuCode && `SKU ${it.skuCode}`,
              it.hsn && `HSN ${it.hsn}`,
            ]
              .filter(Boolean)
              .join(" · ")}
          </Typography>
          <Typography sx={{ fontSize: "0.76rem", color: "#334155", mt: 0.25 }}>
            {qty(it.quantity)} {it.unit} ×{" "}
            {fmtINR(jsl ? it.finalPrice : it.rate)}
            {!jsl && ` · GST ${it.gstRate || 0}%`}
          </Typography>
        </Box>
        <Typography
          sx={{
            fontSize: "0.86rem",
            fontWeight: 800,
            color: INK,
            whiteSpace: "nowrap",
          }}
        >
          {fmtINR(amount)}
        </Typography>
      </Stack>
      {rateChange && (
        <Stack
          direction="row"
          spacing={0.75}
          alignItems="center"
          sx={{
            mt: 0.75,
            px: 1,
            py: 0.5,
            borderRadius: 1.5,
            bgcolor: "#fff7e6",
            color: "#b45309",
          }}
        >
          <AlertTriangle size={13} style={{ flexShrink: 0 }} />
          <Typography
            sx={{ fontSize: "0.72rem", fontWeight: 600, color: "inherit" }}
          >
            Rate changed from the Vendor Master
            {it.fetchedRate != null ? ` (${fmtINR(it.fetchedRate)})` : ""} —
            rate change
            {it.rateChangeRequestNumber
              ? ` ${it.rateChangeRequestNumber}`
              : ""}{" "}
            is {it.rateChangeStatus === "PENDING" ? "pending" : "rejected"}
          </Typography>
        </Stack>
      )}
    </Box>
  );
};

// The saved PO's PDF as approving it prints it — signature + stamp included when
// this user may decide it (`signed`). Blob URL, released on close.
// `locBody` ({ locationToken } | { locationSkipped }) shows the place being signed from; a new
// one re-renders the preview.
const usePoPdf = (po, ready, locBody, onSigned) => {
  const [previewPdf] = useApprovalPreviewPurchaseOrderPdfMutation();
  const [state, setState] = useState({ url: "", error: "", loading: true, signed: false });
  const [attempt, setAttempt] = useState(0);
  const locKey = locBody?.locationToken || (locBody?.locationSkipped ? "skip" : "");
  const key = ready ? `${po?._id}:${po?.updatedAt || ""}:${attempt}:${locKey}` : "";
  useEffect(() => {
    if (!key) return undefined;
    let url = "";
    let live = true;
    previewPdf(locBody ? { id: po._id, ...locBody } : po._id)
      .unwrap()
      .then(({ blob, signed } = {}) => {
        if (!(blob instanceof Blob) || blob.type === "application/json")
          throw new Error("The preview did not return a PDF");
        url = URL.createObjectURL(blob);
        if (live) {
          setState({ url, error: "", loading: false, signed: Boolean(signed) });
          onSigned?.(Boolean(signed));
        }
        else URL.revokeObjectURL(url);
      })
      .catch((err) => {
        if (live)
          setState({
            url: "",
            error: errorText(err, "Could not make the PDF"),
            loading: false,
            signed: false,
          });
      });
    return () => {
      live = false;
      if (url) URL.revokeObjectURL(url);
    };
    // `key` stands for the PO version being shown.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const retry = () => {
    setState({ url: "", error: "", loading: true, signed: false });
    setAttempt((n) => n + 1);
  };
  return { ...state, retry };
};

// `review` = the MD's Review & Sign of a PO the system approved (no approval to give, nothing to reject): the same
// screen and the same signing location / signature / stamp, but the one action signs the PO and changes no status.
const ApprovalForm = ({ po: given, approvePo, deciding, onClose, review = false }) => {
  const { enqueueSnackbar } = useSnackbar();
  const [remarks, setRemarks] = useState("");
  // Signature & Stamp: the default images this approval prints. The MD or a
  // settings.edit holder can change them (the server enforces it); the PDF
  // preview re-renders when the dialog closes so it shows what will be applied.
  const isMd = useSelector((s) => isMdUser(s.auth.user));
  const canEditSettings = usePermission("settings.edit");
  const canManageSignature = isMd || canEditSettings;
  const [signatureOpen, setSignatureOpen] = useState(false);
  // The full PO (a list row may carry less — the MD dashboard passes only its id).
  // The PDF and the decision wait for it: approving or previewing a stand-in
  // would show the approver an empty PO.
  const {
    data,
    isError,
    error: loadError,
    isFetching,
    refetch,
  } = useGetPurchaseOrderQuery(given._id);
  const full = data?.data || null;
  const po = full || given;
  const loadFailed = !full && isError;
  // Where the approver is, read only while they are about to sign (the preview came back signed).
  const [willSign, setWillSign] = useState(false);
  const loc = useSigningLocation(Boolean(full) && willSign, `PO:${given._id}`);
  const pdf = usePoPdf(po, Boolean(full), loc.payload, setWillSign);
  const jsl = po.poFormatType === "JSL";
  const items = po.items || [];
  const indents = (
    po.indentNumbers?.length ? po.indentNumbers : [po.indentNumber]
  )
    .filter(Boolean)
    .join(", ");
  const pdfName = `${String(poDisplayNumber(po)).replace(/[^\w.-]/g, "_")}.pdf`;

  // Rate changes still waiting in Purchase Approval hold the PO (the server refuses
  // the approval as well — this just says so before the click).
  const pendingRates = items.filter((it) => it.rateChangeStatus === "PENDING");

  const decide = async (decision) => {
    if (deciding) return; // one decision per click
    if (decision === "APPROVED" && loc.stale()) {
      loc.refresh();
      enqueueSnackbar("Your location was refreshed — check it, then approve again", { variant: "info" });
      return;
    }
    try {
      const res = await approvePo({
        id: po._id,
        // A review has no decision to give — only the signing.
        ...(review ? {} : { decision }),
        remarks: remarks.trim(),
        // Rejecting signs nothing, so only an approval carries the location.
        ...(decision === "APPROVED" ? loc.payload || {} : {}),
      }).unwrap();
      const msg =
        decision === "REJECTED"
          ? "PO rejected"
          : review
            ? `PO reviewed and signed — ${poDisplayNumber(res?.data)}`
            : `PO approved — ${poDisplayNumber(res?.data)}`;
      enqueueSnackbar(msg, {
        variant: decision === "REJECTED" ? "info" : "success",
      });
      onClose(true);
    } catch (err) {
      if (/signing location/i.test(err?.data?.message || "")) loc.refresh();
      enqueueSnackbar(err?.data?.message || "Failed to save decision", {
        variant: "error",
      });
    }
  };

  return (
    <>
      <DialogTitle
        component="div"
        sx={{
          px: 2.5,
          py: 1.5,
          display: "flex",
          alignItems: "center",
          gap: 1.25,
          borderBottom: `1px solid ${LINE}`,
        }}
      >
        <Box
          sx={{
            width: 34,
            height: 34,
            borderRadius: "50%",
            display: "grid",
            placeItems: "center",
            bgcolor: alpha(BLUE, 0.1),
            color: BLUE,
            flexShrink: 0,
          }}
        >
          <ClipboardCheck size={18} />
        </Box>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Stack
            direction="row"
            alignItems="center"
            spacing={1}
            flexWrap="wrap"
            useFlexGap
          >
            <Typography sx={{ fontWeight: 800, fontSize: "1rem", color: INK }}>
              {review ? "Review & Sign Purchase Order" : "Review & Approve Purchase Order"}
            </Typography>
            <Chip
              size="small"
              label={poDisplayNumber(po)}
              sx={{
                height: 22,
                fontWeight: 700,
                bgcolor: alpha(BLUE, 0.08),
                color: BLUE,
              }}
            />
          </Stack>
          <Typography sx={{ fontSize: "0.74rem", color: SUB }}>
            {review
              ? "MD review · Check the details and the PDF, then sign — this PO is already approved"
              : "Step 1.4A · Check the details and the PDF, then approve or reject"}
          </Typography>
        </Box>
        <IconButton
          size="small"
          onClick={() => onClose(false)}
          disabled={deciding}
        >
          <X size={18} />
        </IconButton>
      </DialogTitle>

      {loadFailed ? (
        <DialogContent
          data-testid="po-approval-load-error"
          sx={{ display: "grid", placeItems: "center", p: 3, textAlign: "center" }}
        >
          <Box>
            <AlertTriangle size={30} color="#b45309" />
            <Typography
              sx={{ mt: 1, fontSize: "0.92rem", fontWeight: 700, color: INK }}
            >
              The purchase order could not be loaded
            </Typography>
            <Typography sx={{ fontSize: "0.8rem", color: SUB, maxWidth: 420 }}>
              {errorText(loadError, "Could not load the purchase order")}.
              Nothing has been approved or rejected.
            </Typography>
            <Button
              size="small"
              startIcon={
                isFetching ? <CircularProgress size={14} /> : <RefreshCw size={14} />
              }
              onClick={refetch}
              disabled={isFetching}
              sx={{ mt: 1, fontWeight: 700 }}
              data-testid="po-approval-load-retry"
            >
              Try again
            </Button>
          </Box>
        </DialogContent>
      ) : (
      <DialogContent
        sx={{
          p: 0,
          display: "grid",
          overflow: { xs: "auto", md: "hidden" },
          gridTemplateColumns: {
            xs: "1fr",
            md: "400px minmax(0, 1fr)",
            lg: "440px minmax(0, 1fr)",
          },
          gridTemplateRows: { md: "minmax(0, 1fr)" },
        }}
      >
        {/* Details */}
        <Stack
          spacing={1.5}
          sx={{
            p: 2,
            bgcolor: "#f8fafc",
            overflowY: { md: "auto" },
            borderRight: { md: `1px solid ${LINE}` },
          }}
        >
          {review && (
            <Alert severity="info" data-testid="po-review-note" sx={{ borderRadius: 2, fontSize: "0.78rem", py: 0.25 }}>
              {po.releaseStatus === "RELEASED"
                ? "Already approved and released. The copy the vendor received stays exactly as it was sent — your signed PDF is saved as a separate version, and nothing is re-sent."
                : "Already approved automatically — your review does not hold anything back. Signing adds your signature, stamp and location to this PO's PDF."}
            </Alert>
          )}
          <Section title="Vendor">
            <Stack direction="row" spacing={1.25} alignItems="flex-start">
              <Building2
                size={18}
                color={BLUE}
                style={{ flexShrink: 0, marginTop: 2 }}
              />
              <Box sx={{ minWidth: 0 }}>
                <Typography
                  sx={{ fontWeight: 800, fontSize: "0.92rem", color: INK }}
                >
                  {po.vendorName || "—"}
                </Typography>
                <Typography sx={{ fontSize: "0.74rem", color: SUB }}>
                  {[
                    po.vendorGST && `GST ${po.vendorGST}`,
                    po.vendorPAN && `PAN ${po.vendorPAN}`,
                  ]
                    .filter(Boolean)
                    .join(" · ") || "GST / PAN not on file"}
                </Typography>
                {po.vendorAddress && (
                  <Typography sx={{ fontSize: "0.74rem", color: SUB }}>
                    {po.vendorAddress}
                  </Typography>
                )}
                <Typography sx={{ fontSize: "0.74rem", color: SUB }}>
                  {[po.vendorPhone, po.vendorEmail].filter(Boolean).join(" · ")}
                </Typography>
              </Box>
            </Stack>
          </Section>

          <Section title="Order details">
            <Box
              sx={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 1.5 }}
            >
              <Fact label="PO Date" value={fmtDate(po.poDate)} />
              <Fact
                label="Expected Delivery"
                value={
                  po.expectedDeliveryDate
                    ? fmtDate(po.expectedDeliveryDate)
                    : ""
                }
              />
              <Fact label="Lead Time" value={po.leadTime} />
              <Fact
                label="Payment Terms"
                value={
                  po.paymentTerms ||
                  (po.creditPeriod ? `${po.creditPeriod} days credit` : "")
                }
              />
              <Fact label="Indent" value={indents} />
              <Fact
                label="Format"
                value={
                  PO_FORMAT_LABEL[po.poFormatType] || PO_FORMAT_LABEL.OTHER
                }
              />
              {po.deliveryTerms && (
                <Box sx={{ gridColumn: "1 / -1" }}>
                  <Fact label="Delivery Terms" value={po.deliveryTerms} />
                </Box>
              )}
            </Box>
          </Section>

          <Section title={`Items (${items.length})`}>
            {!full && !items.length ? (
              <CircularProgress size={18} />
            ) : (
              items.map((it, i) => (
                <ItemRow key={it._id || i} it={it} jsl={jsl} first={i === 0} />
              ))
            )}
            <Box sx={{ mt: 1, pt: 1, borderTop: `1px dashed ${LINE}` }}>
              {!jsl && (
                <>
                  <Stack direction="row" justifyContent="space-between">
                    <Typography sx={{ fontSize: "0.78rem", color: SUB }}>
                      Taxable value
                    </Typography>
                    <Typography sx={{ fontSize: "0.78rem", fontWeight: 700 }}>
                      {fmtINR(po.totalTaxableValue)}
                    </Typography>
                  </Stack>
                  <Stack direction="row" justifyContent="space-between">
                    <Typography sx={{ fontSize: "0.78rem", color: SUB }}>
                      GST
                    </Typography>
                    <Typography sx={{ fontSize: "0.78rem", fontWeight: 700 }}>
                      {fmtINR(po.totalGSTAmount)}
                    </Typography>
                  </Stack>
                </>
              )}
              <Stack
                direction="row"
                justifyContent="space-between"
                alignItems="center"
                sx={{ mt: 0.5 }}
              >
                <Typography
                  sx={{ fontSize: "0.86rem", fontWeight: 800, color: INK }}
                >
                  Grand total
                </Typography>
                <Typography
                  sx={{ fontSize: "1rem", fontWeight: 800, color: BLUE }}
                >
                  {fmtINR(po.grandTotal)}
                </Typography>
              </Stack>
            </Box>
          </Section>

          {po.remarks && (
            <Section title="Remarks on the PO">
              <Typography
                sx={{
                  fontSize: "0.8rem",
                  color: "#334155",
                  whiteSpace: "pre-wrap",
                }}
              >
                {po.remarks}
              </Typography>
            </Section>
          )}
        </Stack>

        {/* PDF */}
        <Box
          sx={{
            display: "flex",
            flexDirection: "column",
            minHeight: { xs: "70vh", md: 0 },
            bgcolor: "#eef2f7",
          }}
        >
          <Stack
            direction="row"
            alignItems="center"
            spacing={1}
            sx={{
              px: 2,
              py: 1,
              bgcolor: "#fff",
              borderBottom: `1px solid ${LINE}`,
            }}
          >
            <FileText size={16} color="#dc2626" />
            <Typography
              sx={{
                flex: 1,
                minWidth: 0,
                fontSize: "0.82rem",
                fontWeight: 800,
                color: INK,
              }}
              noWrap
            >
              PO PDF{" "}
              <Typography
                component="span"
                sx={{ fontSize: "0.74rem", color: SUB, fontWeight: 600 }}
              >
                · preview of {poDisplayNumber(po)}
              </Typography>
              {pdf.url && (
                <Typography
                  component="span"
                  data-testid="po-approval-pdf-signature"
                  data-signed={pdf.signed ? "yes" : "no"}
                  sx={{
                    ml: 1,
                    fontSize: "0.72rem",
                    fontWeight: 700,
                    color: pdf.signed ? "#047857" : SUB,
                  }}
                >
                  {pdf.signed
                    ? (review ? "· with your signature & stamp applied on signing" : "· with the signature & stamp applied on approval")
                    : (review ? "· signature & stamp are added when you sign it" : "· signature & stamp are added when an approver approves it")}
                </Typography>
              )}
            </Typography>
            <Tooltip title="Open in a new tab">
              <span>
                <IconButton
                  size="small"
                  href={pdf.url || undefined}
                  target="_blank"
                  rel="noopener"
                  disabled={!pdf.url}
                >
                  <ExternalLink size={16} />
                </IconButton>
              </span>
            </Tooltip>
            <Tooltip title="Download">
              <span>
                <IconButton
                  size="small"
                  href={pdf.url || undefined}
                  download={pdfName}
                  disabled={!pdf.url}
                >
                  <Download size={16} />
                </IconButton>
              </span>
            </Tooltip>
          </Stack>
          <Box sx={{ flex: 1, display: "flex", minHeight: 0 }}>
            {pdf.url ? (
              <iframe
                title="PO PDF preview"
                src={pdf.url}
                style={{ border: 0, width: "100%", flexGrow: 1 }}
              />
            ) : (
              <Box
                sx={{
                  flexGrow: 1,
                  display: "grid",
                  placeItems: "center",
                  p: 3,
                  textAlign: "center",
                }}
              >
                {pdf.loading ? (
                  <Box>
                    <CircularProgress size={28} />
                    <Typography
                      sx={{ mt: 1.25, fontSize: "0.84rem", color: SUB }}
                    >
                      Preparing the PO PDF…
                    </Typography>
                  </Box>
                ) : (
                  <Box>
                    <AlertTriangle size={30} color="#b45309" />
                    <Typography
                      sx={{
                        mt: 1,
                        fontSize: "0.86rem",
                        fontWeight: 700,
                        color: INK,
                      }}
                    >
                      The PDF could not be shown
                    </Typography>
                    <Typography
                      sx={{ fontSize: "0.78rem", color: SUB, maxWidth: 360 }}
                    >
                      {pdf.error}. The details on the left are what you approve.
                    </Typography>
                    <Button
                      size="small"
                      startIcon={<RefreshCw size={14} />}
                      onClick={pdf.retry}
                      sx={{ mt: 1, fontWeight: 700 }}
                    >
                      Try again
                    </Button>
                  </Box>
                )}
              </Box>
            )}
          </Box>
        </Box>
        {pendingRates.length > 0 && (
          <Alert
            severity="warning"
            data-testid="po-approval-rate-hold"
            sx={{ mb: 2 }}
          >
            {pendingRates.length} rate change
            {pendingRates.length === 1 ? "" : "s"} (
            {pendingRates.map((it) => it.rateChangeRequestNumber).join(", ")})
            await approval in Purchase Approval — this PO can be approved once{" "}
            {pendingRates.length === 1 ? "it is" : "they are"} decided.
          </Alert>
        )}
        <TextField
          label="Remarks"
          fullWidth
          multiline
          minRows={2}
          value={remarks}
          onChange={(e) => setRemarks(e.target.value)}
          placeholder="Optional approval / rejection note"
        />
      </DialogContent>
      )}

      <DialogActions
        sx={{
          px: 2.5,
          py: 1.5,
          gap: 1,
          borderTop: `1px solid ${LINE}`,
          flexWrap: "wrap",
          alignItems: "center",
        }}
      >
        {canManageSignature && (
          <Button
            variant="outlined"
            startIcon={<Stamp size={16} />}
            onClick={() => setSignatureOpen(true)}
            disabled={deciding}
            data-testid="po-approval-signature-stamp"
            sx={{ fontWeight: 700, whiteSpace: "nowrap" }}
          >
            Signature &amp; Stamp
          </Button>
        )}
        {/* Where the approver is signing from — in the footer, so the PDF keeps its height. */}
        <Box sx={{ flex: 1, minWidth: { sm: 360 } }}>
          {pdf.signed && <SigningLocationPreview loc={loc} testId="po-location" />}
        </Box>
        <Button
          onClick={() => onClose(false)}
          disabled={deciding}
          sx={{ fontWeight: 700 }}
        >
          Cancel
        </Button>
        {!review && (
          <Button
            color="error"
            variant="outlined"
            startIcon={<XCircle size={16} />}
            onClick={() => decide("REJECTED")}
            disabled={deciding || !full}
            sx={{ fontWeight: 700 }}
          >
            Reject
          </Button>
        )}
        <Button
          color="success"
          variant="contained"
          startIcon={
            deciding ? (
              <CircularProgress size={16} color="inherit" />
            ) : (
              <CheckCircle2 size={16} />
            )
          }
          onClick={() => decide("APPROVED")}
          disabled={deciding || !full || pendingRates.length > 0 || !loc.canConfirm}
          data-testid={review ? "po-review-sign-confirm" : "po-approve-confirm"}
        >
          {review ? "Review & Sign" : "Approve"}
        </Button>
      </DialogActions>
      {canManageSignature && (
        <MdSignatureStampDialog
          open={signatureOpen}
          onClose={() => {
            setSignatureOpen(false);
            pdf.retry();
          }}
        />
      )}
    </>
  );
};

// The form lives inside the Dialog, so it starts fresh each time the dialog opens.
const PurchaseOrderApprovalDialog = ({ open, onClose, po, mode = "approve" }) => {
  const [approveOnly, approveState] = useApprovePurchaseOrderMutation();
  const [reviewSign, reviewState] = useReviewSignPurchaseOrderMutation();
  const review = mode === "review";
  const approvePo = review ? reviewSign : approveOnly;
  const isLoading = review ? reviewState.isLoading : approveState.isLoading;
  return (
    <Dialog
      open={open}
      onClose={() => !isLoading && onClose?.(false)}
      maxWidth="xl"
      fullWidth
      PaperProps={{
        sx: {
          height: { xs: "100%", md: "92vh" },
          maxHeight: { xs: "100%", md: "92vh" },
          m: { xs: 0, md: 4 },
          borderRadius: { xs: 0, md: 3 },
          maxWidth: 1280,
        },
      }}
    >
      {po ? (
        <ApprovalForm
          po={po}
          approvePo={approvePo}
          review={review}
          deciding={isLoading}
          onClose={(done) => onClose?.(done)}
        />
      ) : null}
    </Dialog>
  );
};

export default PurchaseOrderApprovalDialog;
