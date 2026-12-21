import React, { useState, useEffect, useMemo, useRef } from "react";
import {
  Dialog,
  Box,
  Typography,
  TextField,
  Button,
  IconButton,
  Divider,
  Grid,
  MenuItem,
  Autocomplete,
  CircularProgress,
  Paper,
  Tooltip,
  Chip,
  DialogTitle,
  DialogContent,
  DialogActions,
  Checkbox,
  FormControlLabel,
} from "@mui/material";
import { alpha } from "@mui/material/styles";
import {
  X,
  Save,
  ShoppingBag,
  Plus,
  Trash2,
  Building2,
  FileText,
  AlertTriangle,
  Eye,
  CheckCircle2,
  Send,
  ClipboardCheck,
  Info,
} from "lucide-react";
import { useSnackbar } from "notistack";
import { useSelector, useDispatch } from "react-redux";
import {
  useGetAllApprovedItemsQuery,
  useCreatePurchaseOrderMutation,
  useCreatePurchaseOrderFromItemsMutation,
  useCreatePurchaseOrderFromItemsQuietMutation,
  PO_CREATED_TAGS,
  useUpdatePurchaseOrderMutation,
  useRevisePurchaseOrderMutation,
  usePreviewPurchaseOrderPdfMutation,
  useGetPoTermsDefaultsQuery,
} from "../../../store/api/procurementApi";
import {
  useGetVendorsQuery,
  useGetVendorByIdQuery,
} from "../../../store/api/vendorApi";
import { useGetSkuLookupQuery } from "../../../store/api/skuApi";
import {
  conversionRule,
  reversedRuleWarning,
  sameUnit,
  skuConversion,
} from "../../../utils/unitConversion";
import { fmtINR, poDisplayNumber } from "./poMeta";
import { PFMS, pfmsCardSx } from "../pfmsTheme";
import DateInputDDMMYYYY from "../components/DateInputDDMMYYYY";
import PurchaseOrderPdfPreview from "./PurchaseOrderPdfPreview";
import AddVendorForItemModal from "./AddVendorForItemModal";
import ItemVendorPicker from "./ItemVendorPicker";
import { norm, matchVendorProduct } from "./vendorRateMatch";
import {
  LOOKUP,
  newRowId,
  lookupKeyOf,
  lookupParams,
  answerOf,
  startLookup,
  applyAnswer,
  awaitsRate,
  lookupBlock,
  isLookupBlocked,
  unitChangeHint,
  rateChangeOf,
  isFirstRate,
  resetLookup,
} from "./poRateLookup";
import { procurementApi } from "../../../store/api/procurementApi";
import { itemRef, UNITS, toKgsUnit } from "../indents/indentMeta";
import {
  VENDOR_SOURCE_LABEL,
  fixedVendorOf,
  itemVendorBlock,
  assignedVendorsOf,
  isLockedRow,
  isPreselectedRow,
  previousVendorOptions,
  newVendorOptions,
  autoPoFormatOf,
} from "./itemVendor";
import {
  groupFormatOf,
  jslRowProblem,
  hasJslSpec,
  carryJslFields,
  jslLinePayload,
} from "./poGroupFormat";
import { isMdForDirectSave } from "./poDirectSave";
import { awaitsSubmission } from "./poSubmission";
import PoTermsDialog from "./PoTermsDialog";
import {
  RATE_STATUS,
  RATE_LINE_LABEL,
  fmtRate,
  fmtDiff,
} from "../rate-changes/rateChangeMeta";
import { effectivePoTerms, PO_FORMAT_LABEL } from "./poTerms";
import {
  EMPTY_DELIVERY,
  setLeadTime,
  setDeliveryDate,
  setPoDate,
  inheritVendorLead,
  vendorLeadDays,
  deliveryFromSavedPo,
  deliveryErrors,
  parseLeadDays,
} from "./poLeadTime";

/**
 * Create / edit a Vendor Purchase Order (Step 1.4).
 *
 * Business rule: POs are NEVER standalone — an indent with an approved
 * quotation (QUOTATION_APPROVED / PO_READY) must be selected first.
 * Vendors come from the Vendor Master (GET /api/v1/vendors); selecting a vendor
 * auto-fills GST/PAN/address/terms and product rates from `vendor.products`.
 * Legacy POs created from the Party master still display & resolve correctly —
 * the backend (resolveVendor) accepts either a Vendor or a Party id.
 */
const JSL_UNITS = ["Kgs", "MT", "Pcs", "Nos", "Meter"];

// Hide the native number-input spinner arrows so the digits use the full cell width.
const NO_SPIN = {
  "& input[type=number]": { MozAppearance: "textfield" },
  "& input::-webkit-outer-spin-button, & input::-webkit-inner-spin-button": {
    WebkitAppearance: "none",
    margin: 0,
  },
};
const GST_PRESETS = [0, 5, 12, 18, 28];
// The user's local calendar date (toISOString would give yesterday before 05:30 IST).
const todayStr = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

// Origin of an OTHER line's rate — only a user edit (MANUAL) is written back to
// the Vendor Master / Pricing History when the PO is approved.
const rateSourceOf = (it) => {
  if (it.rateEdited) return "MANUAL";
  if (it.fromQuotation) return "APPROVED_QUOTATION";
  if (it.autoRate != null) return "VENDOR_MASTER";
  return it.rateSource || "";
};

// "2 rate changes" — or "2 rate/unit changes" when a unit change is among them (Purchase Approval decides both).
const changeNoun = (n, unitChanges = 0) => `${n} ${unitChanges > 0 ? "rate/unit" : "rate"} change${n === 1 ? "" : "s"}`;

// Rate Change Approvals: a rate that differs from the rate fetched from the
// vendor's Vendor Master (poRateLookup.js — rateChangeOf) needs a reason; saving
// raises the request (server-side) and the vendor's rate only changes once it is
// approved.

// `rid` identifies the row while its vendor-rate lookup is out (poRateLookup.js).
const emptyItem = () => ({
  rid: newRowId(),
  itemName: "",
  skuCode: "",
  skuId: "",
  quantity: "",
  unit: "Pcs",
  rate: "",
  gstRate: 18,
  hsn: "",
  indentId: "",
  indentNumber: "",
  indentItemId: "",
  indentItemDisplayNumber: "",
  approvedQuantity: 0,
  fromApprovedItem: false,
  rateMatched: undefined,
  manual: false,
});
const emptyJslItem = () => ({
  grade: "",
  width: "1250",
  finish: "2B/ME",
  quantity: "",
  unit: "Kgs",
  baseRate: "",
  upfrontDiscount: "",
  bonanzaDiscount: "",
});
const emptyItemFor = (fmt) => (fmt === "JSL" ? emptyJslItem() : emptyItem());

// ── JSL auto-vendor + rate fetch helpers (Step 1.4) ──────────────────────────
// JSL POs are always raised on Jindal Stainless Ltd; rates/specs are pulled from
// that vendor's catalog in the Vendor Master.
const JSL_VENDOR_NAME = "Jindal Stainless Ltd";

// Locate the Jindal vendor in the Vendor-Master list (tolerant of naming variants).
const findJslVendor = (vendors = []) =>
  vendors.find((v) => norm(v.name) === norm(JSL_VENDOR_NAME)) ||
  vendors.find((v) => norm(v.name).includes("jindal"));

// Best-effort parse of grade / width / finish out of an item name + vendor notes.
const JSL_FINISHES = [
  "No.1",
  "No.4",
  "No.8",
  "2B",
  "2D",
  "1D",
  "BA",
  "HR",
  "CR",
  "Mirror",
  "Matt",
];
const parseJslSpec = (...texts) => {
  const text = texts.filter(Boolean).join(" ");
  const out = { grade: "", width: "", finish: "" };
  if (!text) return out;
  for (const f of JSL_FINISHES) {
    const re = new RegExp(
      `(^|[\\s\\-_/(])${f.replace(".", "\\.")}([\\s\\-_/)]|$)`,
      "i",
    );
    if (re.test(text)) {
      out.finish = f;
      break;
    }
  }
  const w =
    text.match(/(\d{2,4}(?:\.\d+)?)\s*mm\b/i) ||
    text.match(/\bW[:\-]?\s*(\d{2,4})\b/i) ||
    text.match(/[x×]\s*(\d{2,4})\b/i);
  if (w) out.width = w[1];
  const g = text.match(
    /\b(?:SS\s*)?(\d{3}[A-Z]?|J\d|2205|2507|DUPLEX|JSLU?\w*)\b/i,
  );
  if (g) out.grade = (g[1] || "").toUpperCase();
  return out;
};

const JSL_GST = 18;
const lineCalc = (it) => {
  const taxable = (Number(it.quantity) || 0) * (Number(it.rate) || 0);
  const tax = (taxable * (Number(it.gstRate) || 0)) / 100;
  return { taxable, tax, total: taxable + tax };
};
const jslLineCalc = (it) => {
  const finalPrice =
    (Number(it.baseRate) || 0) -
    (Number(it.upfrontDiscount) || 0) -
    (Number(it.bonanzaDiscount) || 0);
  const value = (Number(it.quantity) || 0) * finalPrice;
  return { finalPrice, value };
};

const SECTION = { p: 2.5, ...pfmsCardSx };
// By vendor the form is one compact sheet: tighter cards.
const SECTION_COMPACT = { px: 2, py: 1.5, ...pfmsCardSx };
const OTHER_GRID =
  "1.7fr 0.85fr 0.7fr 0.95fr 0.7fr 0.8fr 0.8fr 0.65fr 0.85fr 36px";
// Column titles of the OTHER item rows, each lined up with its column's content:
// numbers sit on the right, and inside an input or select the text starts / ends
// after MUI's 14px inner padding (`inset`), so the title does too.
const OTHER_HEADERS = [
  { label: "Item Name" },
  { label: "SKU" },
  { label: "Qty", align: "right", inset: true },
  { label: "Unit", inset: true },
  { label: "Rate", align: "right", inset: true },
  { label: "GST %", align: "right", inset: true },
  { label: "Taxable", align: "right" },
  { label: "Tax", align: "right" },
  { label: "Total", align: "right" },
  { label: "" },
];
const INPUT_INSET = "14px";
const OtherHeaderRow = () => (
  <Box
    data-testid="po-other-header"
    sx={{
      display: { xs: "none", md: "grid" },
      gridTemplateColumns: OTHER_GRID,
      gap: 1,
      px: 1,
      mb: 0.5,
    }}
  >
    {OTHER_HEADERS.map((h, i) => (
      <Typography
        key={i}
        variant="caption"
        sx={{
          display: "block",
          fontWeight: 800,
          color: PFMS.ink,
          textTransform: "uppercase",
          fontSize: "0.66rem",
          letterSpacing: "0.02em",
          textAlign: h.align || "left",
          ...(h.inset
            ? h.align === "right"
              ? { pr: INPUT_INSET }
              : { pl: INPUT_INSET }
            : {}),
        }}
      >
        {h.label}
      </Typography>
    ))}
  </Box>
);
const JSL_GRID =
  "1.1fr 0.7fr 0.9fr 0.8fr 0.6fr 0.85fr 0.85fr 0.9fr 0.9fr 0.8fr 0.85fr 36px";
// Column titles of the JSL rows on a Jindal card (same columns as the single-vendor JSL form).
const JSL_HEADERS = [
  { label: "Grade" },
  { label: "Width" },
  { label: "Finish" },
  { label: "SKU" },
  { label: "Qty", align: "right", inset: true },
  { label: "Unit", inset: true },
  { label: "Base Rate", align: "right", inset: true },
  { label: "Upfront Disc.", align: "right", inset: true },
  { label: "Bonanza Disc.", align: "right", inset: true },
  { label: "Final Price", align: "right" },
  { label: "Value", align: "right" },
  { label: "" },
];
const JslHeaderRow = () => (
  <Box
    data-testid="po-jsl-header"
    sx={{
      display: { xs: "none", md: "grid" },
      gridTemplateColumns: JSL_GRID,
      gap: 1,
      px: 1,
      mb: 0.5,
    }}
  >
    {JSL_HEADERS.map((h, i) => (
      <Typography
        key={i}
        variant="caption"
        sx={{
          display: "block",
          fontWeight: 800,
          color: PFMS.ink,
          textTransform: "uppercase",
          fontSize: "0.66rem",
          letterSpacing: "0.02em",
          textAlign: h.align || "left",
          ...(h.inset
            ? h.align === "right"
              ? { pr: INPUT_INSET }
              : { pl: INPUT_INSET }
            : {}),
        }}
      >
        {h.label}
      </Typography>
    ))}
  </Box>
);

const PurchaseOrderFormDrawer = ({
  open,
  onClose,
  po = null,
  presetIndent = null,
  presetItemIds = null,
  reviseFrom = null,
}) => {
  const { enqueueSnackbar } = useSnackbar();
  const isEdit = Boolean(po?._id);
  const isRevise = Boolean(reviseFrom?._id);
  // The PO whose data prefills the form (edit target or the cancelled PO to revise).
  const sourcePo = po || reviseFrom;
  const isCreate = !isEdit && !isRevise;

  // "Save PO Directly" skips the approval step, so it's offered to the MD only;
  // everyone else saves a draft for PO Approval. The server enforces the same rule.
  const canDirectSave = useSelector((s) => isMdForDirectSave(s.auth.user));
  const [pendingMode, setPendingMode] = useState(""); // which create button is saving
  const submittingRef = useRef(false); // by vendor: the POs are being created right now

  // Tracks which indent the JSL rows were last auto-built for, so a late-loading
  // vendor catalog re-matches rates without wiping manual edits or rebuilding.
  const builtJslIndentRef = useRef("__none__");

  const [indent, setIndent] = useState(null);
  const [selectedApprovedItems, setSelectedApprovedItems] = useState([]); // New PO item-picker (OTHER create)
  // Assigned Vendor dropdown (New PO): '' = choose approved items manually.
  const [assignedVendorId, setAssignedVendorId] = useState("");
  // New PO by vendor (groupMode): the vendor picked here for an item that has
  // none ({ indentItemId: vendorId }) — kept on the form only, the PO records it —
  // and each vendor's own delivery / payment terms once edited ({ vendorId: terms }).
  const [itemVendorPicks, setItemVendorPicks] = useState({});
  const [vendorTerms, setVendorTerms] = useState({});
  const [vendor, setVendor] = useState(null);
  const [poFormatType, setPoFormatType] = useState("OTHER"); // 'JSL' | 'OTHER'
  // true once the user picks the PO Format themselves: from then on the form leaves it alone until it is reopened.
  const [formatManual, setFormatManual] = useState(false);
  const [approvedVendors, setApprovedVendors] = useState([]); // from Step 1.3 (multi-vendor)
  const [approvedVendorId, setApprovedVendorId] = useState("");
  // expectedDeliveryDate / leadTime / leadAnchor / leadSource follow poLeadTime.js.
  const [header, setHeader] = useState({
    poDate: todayStr(),
    ...EMPTY_DELIVERY,
    deliveryTerms: "",
    paymentTerms: "",
    creditPeriod: 0,
    remarks: "",
  });
  const [items, setItems] = useState([emptyItem()]);
  // Terms & Conditions printed on the PDF. Until edited they follow the
  // format's default (Company Settings); the server stores the default then.
  const [terms, setTerms] = useState({ text: "", edited: false });
  const [termsOpen, setTermsOpen] = useState(false);
  // By vendor: the vendor group whose own Terms & Conditions the dialog edits.
  const [termsFor, setTermsFor] = useState(null);
  // Review before Send for PO Release / Save PO Directly: { saveMode }.
  const [review, setReview] = useState(null);
  // By vendor: the review checklist — { [vendor group key]: true } once that PO
  // was previewed and ticked as reviewed. Send for PO Release needs every PO ticked.
  const [reviewedPos, setReviewedPos] = useState({});
  const [previewedPos, setPreviewedPos] = useState({});
  useEffect(() => {
    if (open) { setReviewedPos({}); setPreviewedPos({}); }
  }, [open]);

  // Draft PDF preview (no save) — holds the temporary blob URL.
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewUrl, setPreviewUrl] = useState("");

  const [createPo, { isLoading: creating }] = useCreatePurchaseOrderMutation();
  const [createFromItems, { isLoading: creatingItems }] =
    useCreatePurchaseOrderFromItemsMutation();
  // By vendor: several POs in a row, lists refreshed once at the end.
  const [createFromItemsQuiet] = useCreatePurchaseOrderFromItemsQuietMutation();
  const [updatePo, { isLoading: updating }] = useUpdatePurchaseOrderMutation();
  const [revisePo, { isLoading: revising }] = useRevisePurchaseOrderMutation();
  const [previewPdf, { isLoading: previewing }] =
    usePreviewPurchaseOrderPdfMutation();
  const { data: termsDefaultsRes } = useGetPoTermsDefaultsQuery(undefined, {
    skip: !open,
  });
  const termsDefaults = termsDefaultsRes?.data;
  const saving = creating || creatingItems || updating || revising;

  // Edit + revise prefill from an existing PO and keep their copied rates (no
  // catalog auto-fill clobbering). Revise still produces a NEW record on save.
  const lockRates = isEdit || isRevise;

  // New PO (create) selects approved ITEMS individually (item-wise PO across
  // indents), not a whole indent — for BOTH OTHER and JSL formats. Edit/revise keep
  // the prefilled-item flow; multi-vendor (Step 1.3) preset indents keep the vendor flow.
  const approvedItemMode = !isEdit && !isRevise && approvedVendors.length === 0;
  // New PO, Other format: the items are grouped by vendor and one Save raises one
  // PO per vendor (each with its own delivery date and payment terms). JSL is
  // always Jindal, so it stays a single-vendor PO.
  const groupMode = approvedItemMode && poFormatType !== "JSL";

  // Global approved-item options for the New PO item-picker. Loaded fresh on every
  // open — an earlier copy can be out of date (an item since PO'd or given a vendor).
  const {
    data: approvedItemsRes,
    isLoading: approvedItemsLoading,
    isFetching: approvedItemsFetching,
  } = useGetAllApprovedItemsQuery(undefined, {
    skip: !open || !approvedItemMode,
    refetchOnMountOrArgChange: true,
  });
  const approvedItemOptions = useMemo(
    () => approvedItemsRes?.data?.items || [],
    [approvedItemsRes],
  );

  // Vendor fixed for the selected items (approved quotation / Pending-for-PO pick):
  // the PO must use it, so the Vendor field is filled from it and locked.
  // Assigned Vendor dropdown: the vendors already fixed for approved items (approved
  // quotation / Pending-for-PO pick) — of the indent the form was opened from, else
  // of every approved item. Picking one fills its items; the item picker then lists
  // only that vendor's items (plus whatever is already selected).
  const assignedVendors = useMemo(
    () =>
      assignedVendorsOf(
        presetIndent?._id
          ? approvedItemOptions.filter(
              (o) => String(o.indentId) === String(presetIndent._id),
            )
          : approvedItemOptions,
      ),
    [approvedItemOptions, presetIndent],
  );
  const pickerOptions = useMemo(() => {
    if (!assignedVendorId) return approvedItemOptions;
    const picked = new Set(
      selectedApprovedItems.map((o) => String(o.indentItemId)),
    );
    return approvedItemOptions.filter(
      (o) =>
        picked.has(String(o.indentItemId)) ||
        (o.vendorState === "SET" && String(o.vendorId) === assignedVendorId),
    );
  }, [approvedItemOptions, assignedVendorId, selectedApprovedItems]);

  // (By vendor there is no single PO vendor to fix — each group is its own PO.)
  const fixedVendor = useMemo(
    () =>
      approvedItemMode && !groupMode
        ? fixedVendorOf(selectedApprovedItems)
        : null,
    [approvedItemMode, groupMode, selectedApprovedItems],
  );

  const { data: vendorsRes, isLoading: vendorsLoading } = useGetVendorsQuery(
    { limit: 500, sort: "name" },
    { skip: !open },
  );
  const vendorOptions = useMemo(() => vendorsRes?.data || [], [vendorsRes]);
  // The row Vendor dropdown's "All vendors" list — built once, not per row on every keystroke.
  const allVendorRowOptions = useMemo(
    () => newVendorOptions(vendorOptions).map((o) => ({ ...o, _group: "All vendors" })),
    [vendorOptions],
  );

  // Authoritative catalog: fetch the selected vendor by id (GET /api/v1/vendors/:id)
  // so rate/GST/HSN come straight from the Vendor Master, not a possibly-trimmed
  // list payload. Falls back to the list record while the detail request loads.
  const { data: vendorByIdRes } = useGetVendorByIdQuery(vendor?._id, {
    skip: !open || !vendor?._id,
  });
  const vendorFull = vendorByIdRes?.data;

  // SKU Master purchase-unit conversions of the lines on the form ("1 BOX = 25
  // PCS"), shown under the Unit so the buyer sees what the PO will stock as.
  // Quantities, rates and totals stay in the line's own unit.
  const lineSkuIds = useMemo(
    () =>
      [
        ...new Set(
          items
            .map((it) => it.skuId)
            .filter(Boolean)
            .map(String),
        ),
      ].sort(),
    [items],
  );
  const { data: lineSkusRes } = useGetSkuLookupQuery(
    { ids: lineSkuIds.join(","), limit: 2000 },
    { skip: !open || !lineSkuIds.length },
  );
  const lineSkuById = useMemo(
    () => new Map((lineSkusRes?.data || []).map((s) => [String(s._id), s])),
    [lineSkusRes],
  );
  const vendorProducts = useMemo(
    () => vendorFull?.products || vendor?.products || [],
    [vendorFull, vendor],
  );

  // Hydrate on open.
  useEffect(() => {
    if (!open) return;
    builtJslIndentRef.current = "__none__";
    setFormatManual(false);
    if (sourcePo) {
      // Prefill from the edit target OR the cancelled PO being revised.
      setIndent({
        _id: sourcePo.indentId,
        indentNumber: sourcePo.indentNumber,
      });
      const v = vendorOptions.find(
        (p) => p._id === (sourcePo.vendorId?._id || sourcePo.vendorId),
      );
      setVendor(
        v || {
          _id: sourcePo.vendorId?._id || sourcePo.vendorId,
          name: sourcePo.vendorName,
        },
      );
      const poDate = isRevise
        ? todayStr()
        : sourcePo.poDate
          ? sourcePo.poDate.slice(0, 10)
          : todayStr();
      setHeader({
        ...deliveryFromSavedPo(sourcePo, poDate, { revise: isRevise }),
        deliveryTerms: sourcePo.deliveryTerms || "",
        paymentTerms: sourcePo.paymentTerms || "",
        creditPeriod: sourcePo.creditPeriod || 0,
        remarks: sourcePo.remarks || "",
      });
      const fmt = sourcePo.poFormatType === "JSL" ? "JSL" : "OTHER";
      setPoFormatType(fmt);
      // Edit: the terms this PO prints now (an older PO prints its Remarks).
      // Revise: the cancelled PO's own terms, else the current default.
      const ownTerms = isRevise
        ? (sourcePo.termsAndConditions || "").trim()
        : effectivePoTerms(sourcePo, null);
      setTerms({ text: ownTerms, edited: Boolean(ownTerms) });
      setItems(
        sourcePo.items?.length
          ? sourcePo.items.map((it) =>
              fmt === "JSL"
                ? {
                    grade: it.grade || "",
                    width: it.width || "",
                    finish: it.finish || "",
                    skuCode: it.skuCode || "",
                    skuId: it.skuId || "",
                    itemName: it.itemName || "",
                    quantity: it.quantity,
                    unit: it.unit || "Kgs",
                    baseRate: it.baseRate ?? "",
                    upfrontDiscount: it.upfrontDiscount ?? "",
                    bonanzaDiscount: it.bonanzaDiscount ?? "",
                    indentId: it.indentId || "",
                    indentNumber: it.indentNumber || "",
                    indentItemId: it.indentItemId || "",
                    indentItemDisplayNumber: it.indentItemDisplayNumber || "",
                    manual: true,
                    rateMatched: true,
                  }
                : {
                    rid: newRowId(),
                    itemName: it.itemName,
                    skuCode: it.skuCode || "",
                    skuId: it.skuId || "",
                    quantity: it.quantity,
                    unit: it.unit || "Pcs",
                    rate: it.rate,
                    gstRate: it.gstRate,
                    hsn: it.hsn || "",
                    indentId: it.indentId || "",
                    indentNumber: it.indentNumber || "",
                    indentItemId: it.indentItemId || "",
                    indentItemDisplayNumber: it.indentItemDisplayNumber || "",
                    manual: true,
                    rateMatched: true,
                    rateSource: it.rateSource || "",
                    rateEdited: it.rateSource === "MANUAL",
                    // The vendor rate the line was saved against, and its rate change request.
                    autoRate: it.fetchedRate ?? undefined,
                    savedRate: it.rate,
                    savedUnit: it.unit,
                    rateChangeStatus: it.rateChangeStatus || "",
                    rateChangeRequestNumber: it.rateChangeRequestNumber || "",
                  },
            )
          : [emptyItemFor(fmt)],
      );
    } else {
      setIndent(null);
      setVendor(null);
      setApprovedVendors([]);
      setApprovedVendorId("");
      setAssignedVendorId("");
      setSelectedApprovedItems([]);
      setItemVendorPicks({});
      setVendorTerms({});
      setPoFormatType("OTHER");
      setHeader({
        poDate: todayStr(),
        ...EMPTY_DELIVERY,
        deliveryTerms: "",
        paymentTerms: "",
        creditPeriod: 0,
        remarks: "",
      });
      setTerms({ text: "", edited: false });
      setItems([emptyItem()]);
      // Preset multi-vendor (Step 1.3) indents keep the legacy approved-vendor path;
      // simple/item-level preset indents are pre-selected in the item-picker once the
      // global approved-items list loads (handled by the preset effect below).
      if (
        presetIndent &&
        (presetIndent?.quotationApprovalStep?.approvedVendors?.length || 0) > 0
      ) {
        applyIndent(presetIndent);
      }
    }
    // Keyed by the indent's ID, not the object: saving one PO refetches the indent (new object, same indent), and
    // that must not reset the form — a partial failure keeps the failed vendors' items and everything typed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, po, presetIndent?._id, reviseFrom]);

  // The selected vendor's default Lead Time (Vendor Master) starts the Lead Time /
  // Expected Delivery Date pair — however the vendor got picked (Vendor field,
  // assigned/approved vendor, JSL's Jindal). Values the user entered or the
  // saved PO's are kept. Uses the fetched record once it is this vendor's.
  const vendorDefaultLead = vendorLeadDays(
    vendorFull && String(vendorFull._id) === String(vendor?._id || "")
      ? vendorFull
      : vendor,
  );
  useEffect(() => {
    if (!open) return;
    setHeader((h) => inheritVendorLead(h, vendorDefaultLead));
  }, [open, vendor?._id, vendorDefaultLead]);

  // JSL auto-flow (create): force Jindal Stainless Ltd as the vendor and fill any
  // missing base rates from its catalog as the catalog (or selection) loads. Rows
  // themselves come from the shared Approved Item(s) picker — JSL no longer builds
  // from a whole indent. Never runs in edit/revise mode so copied POs are left as-is.
  useEffect(() => {
    if (!open || lockRates || poFormatType !== "JSL") return;
    const jindal = findJslVendor(vendorOptions);
    if (!jindal) return; // catalog list not loaded yet — effect re-runs when it arrives
    // A vendor fixed for the items wins — a mismatch is reported, never overridden.
    if (vendor?._id !== jindal._id && !fixedVendor) applyJslVendorTerms(jindal);
    // Fill missing rates from the (possibly late-loaded) catalog, keeping manual edits.
    const products = vendorProducts.length
      ? vendorProducts
      : jindal.products || [];
    setItems((cur) => fillJslRates(cur, { products }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    open,
    lockRates,
    poFormatType,
    vendorOptions,
    vendorProducts,
    selectedApprovedItems,
    fixedVendor,
  ]);

  // The indent's source line items (multi-item, with a legacy single-product fallback).
  const indentSourceItems = (ind) => {
    if (!ind) return [];
    return ind.items?.length
      ? ind.items
      : ind.productNameRevised
        ? [
            {
              itemName: ind.productNameRevised,
              skuCode: ind.skuCode,
              skuId: ind.skuId,
              unit: ind.unit,
              approvedQuantity: ind.approvedQuantity,
              quantity: ind.quantity,
            },
          ]
        : [];
  };

  // The Jindal catalog used for JSL rate matching — prefer the full fetched catalog
  // (when Jindal is the selected vendor), else the list record's products.
  const jslProducts = () => {
    const jindal = findJslVendor(vendorOptions);
    if (
      vendor?._id &&
      jindal &&
      String(vendor._id) === String(jindal._id) &&
      vendorProducts.length
    )
      return vendorProducts;
    return jindal?.products || [];
  };

  // Map one approved-item option → an OTHER PO row (name/SKU read-only downstream).
  const buildOtherRowFromApproved = (o) => ({
    ...emptyItem(),
    itemName: o.itemName || "",
    skuCode: o.skuCode || "",
    skuId: o.skuId || "",
    quantity: o.approvedQuantity || "",
    unit: o.unit || "Pcs",
    indentId: o.indentId || "",
    indentNumber: o.indentNumber || "",
    indentItemId: o.indentItemId || "",
    indentItemDisplayNumber:
      o.indentItemDisplayNumber || o.itemDisplayNumber || "",
    approvedQuantity: o.approvedQuantity || 0,
    fromApprovedItem: true,
  });

  // Map one approved-item option → a JSL PO row: parse grade/width/finish from the
  // item name + vendor notes, auto-fill base rate/unit from the Jindal catalog.
  const buildJslRowFromApproved = (o, products = []) => {
    const match = matchVendorProduct(products, {
      skuCode: o.skuCode,
      itemName: o.itemName,
    });
    const spec = parseJslSpec(o.itemName, match?.notes);
    return {
      ...emptyJslItem(),
      grade: spec.grade || o.itemName || "",
      width: spec.width || "1250",
      finish: spec.finish || "2B/ME",
      quantity: o.approvedQuantity || "",
      // Prefer the Jindal vendor-catalog unit (the actual master data for JSL
      // items) over the indent's unit — the indent's generic Unit dropdown
      // (Pcs/KGS/Meter/...) doesn't cover JSL-specific units (Kgs/MT/Nos), so it
      // silently normalizes those to "Pcs" at indent-creation time.
      unit: match?.unit || o.unit || "Kgs",
      baseRate: match ? (match.rate ?? 0) : 0,
      gstRate: JSL_GST,
      itemName: o.itemName || "",
      skuCode: o.skuCode || match?.skuCode || "",
      skuId: o.skuId || match?.skuId || "",
      indentId: o.indentId || "",
      indentNumber: o.indentNumber || "",
      indentItemId: o.indentItemId || "",
      indentItemDisplayNumber:
        o.indentItemDisplayNumber || o.itemDisplayNumber || "",
      approvedQuantity: o.approvedQuantity || 0,
      fromApprovedItem: true,
      rateMatched: !!match,
      manual: false,
    };
  };

  // Build PO rows from the selected approved items in the current format's shape.
  const buildRowsFromApproved = (vals, fmt) => {
    if (!vals.length) return [emptyItemFor(fmt)];
    return fmt === "JSL"
      ? vals.map((o) => buildJslRowFromApproved(o, jslProducts()))
      : vals.map(buildOtherRowFromApproved);
  };

  // Re-fill rates from the (possibly late-loaded) catalog WITHOUT touching rows
  // the user manually edited or rows that already have a rate.
  const fillJslRates = (rows, vendorObj) => {
    const products = vendorObj?.products || [];
    return rows.map((it) => {
      if (it.manual) return it;
      const match = matchVendorProduct(products, {
        skuCode: it.skuCode,
        itemName: it.itemName,
      });
      if (!match) return { ...it, rateMatched: it.rateMatched ?? false };
      const hasRate = it.baseRate !== "" && Number(it.baseRate) > 0;
      return {
        ...it,
        baseRate: hasRate ? it.baseRate : (match.rate ?? it.baseRate),
        unit: it.unit || match.unit || "Kgs",
        rateMatched: true,
      };
    });
  };

  // JSL vendor terms — snapshot Jindal's credit/payment defaults (its lead time
  // comes from the vendor-default effect).
  const applyJslVendorTerms = (v) => {
    setVendor(v);
    setHeader((h) => ({
      ...h,
      creditPeriod: v.creditPeriodDays ?? h.creditPeriod,
      paymentTerms:
        h.paymentTerms ||
        (v.creditPeriodDays ? `${v.creditPeriodDays} days credit` : ""),
    }));
  };

  // Seed PO lines from the indent's approved items (multi-item, with a
  // legacy single-product fallback). Uses approved → revised → requested qty.
  const applyIndent = (ind) => {
    setIndent(ind);
    // JSL: vendor stays Jindal; items + rates are rebuilt by the auto-vendor effect.
    if (poFormatType === "JSL") {
      builtJslIndentRef.current = "__none__";
      return;
    }
    // Multi-vendor (Step 1.3) approved vendors drive the vendor picker when present.
    const avs = ind?.quotationApprovalStep?.approvedVendors || [];
    setApprovedVendors(avs);
    setApprovedVendorId("");
    if (avs.length) {
      // Auto-select the only vendor still awaiting a PO, if there is exactly one.
      const pending = avs.filter((v) => !v.poId);
      if (pending.length === 1) applyApprovedVendor(pending[0]);
      return; // items are set by applyApprovedVendor; skip the indent-item seeding
    }
    if (!ind) return;
    setItems((cur) => {
      const hasContent = cur.some((it) => it.itemName);
      if (hasContent) return cur;
      const lines = indentSourceItems(ind).map((it, idx) => ({
        ...emptyItem(),
        itemName: it.itemName || "",
        skuCode: it.skuCode || "",
        skuId: it.skuId || "",
        quantity:
          it.approvedQuantity || it.revisedQuantity || it.quantity || "",
        unit: it.unit || "Pcs",
        indentItemId: it._id || "",
        indentItemDisplayNumber: itemRef(ind.indentNumber, it, idx),
      }));
      return lines.length ? lines : cur;
    });
  };

  // Multi-vendor: select one approved vendor (Step 1.3) → prefill that vendor's
  // approved items (qty/rate/gst). One PO is created per approved vendor.
  const applyApprovedVendor = (av) => {
    if (!av) {
      setApprovedVendorId("");
      setVendor(null);
      setItems([emptyItem()]);
      return;
    }
    const vid = av.vendorId?._id || av.vendorId || "";
    setApprovedVendorId(vid);
    const party = vendorOptions.find((p) => p._id === vid);
    const v = party || { _id: vid, name: av.vendorName };
    setVendor(v);
    if (party) {
      setHeader((h) => ({
        ...h,
        creditPeriod: party.creditPeriodDays ?? h.creditPeriod,
        paymentTerms:
          h.paymentTerms ||
          (party.creditPeriodDays
            ? `${party.creditPeriodDays} days credit`
            : ""),
      }));
    }
    const lines = (av.items || []).map((it) => ({
      ...emptyItem(),
      itemName: it.itemName || "",
      skuCode: it.skuCode || "",
      skuId: it.skuId?._id || it.skuId || "",
      quantity: it.approvedQty || "",
      unit: it.unit || "Pcs",
      rate: it.approvedRate ?? "",
      gstRate: it.gstRate ?? 18,
      // Approved-quotation rates are negotiated — keep them; don't overwrite from
      // the Vendor Master catalog (and don't treat them as a user rate edit). The
      // lookup still shows the vendor's catalog rate; a rate other than the
      // quotation's AND the vendor's is the doer's change.
      manual: true,
      fromQuotation: true,
      quotationRate: it.approvedRate ?? undefined,
    }));
    setItems(lines.length ? lines : [emptyItem()]);
  };

  // Vendor select: snapshot terms only. Item rate/GST/HSN auto-fill is handled
  // reactively by the OTHER auto-fill effect below (re-runs on vendor / item /
  // SKU change), so the catalog match logic lives in one place; the default
  // Lead Time by the vendor-default effect above.
  const applyVendor = (v) => {
    setVendor(v);
    if (!v) return;
    setHeader((h) => ({
      ...h,
      creditPeriod: v.creditPeriodDays ?? h.creditPeriod,
      paymentTerms:
        h.paymentTerms ||
        (v.creditPeriodDays ? `${v.creditPeriodDays} days credit` : ""),
    }));
  };

  // New PO item-picker (OTHER + JSL create): selecting approved items builds the PO
  // item table directly — one read-only row per selected item, qty preset to the
  // approved quantity, rows shaped to the current format. Rates auto-fill from the
  // Vendor Master (OTHER) / Jindal catalog (JSL). The same indent's other items stay
  // available for separate POs.
  // `assigned` (optional) sets the Assigned Vendor dropdown along with the items.
  const applyApprovedItems = (vals, assigned) => {
    if (assigned !== undefined) setAssignedVendorId(assigned);
    setSelectedApprovedItems(vals);
    // Rows of items that stay selected keep their edits (qty, rate, reason).
    const kept = new Map(
      items
        .filter((it) => it.indentItemId)
        .map((it) => [String(it.indentItemId), it]),
    );
    const fresh = buildRowsFromApproved(vals, poFormatType);
    setItems(
      vals.length
        ? fresh.map((row, i) => kept.get(String(vals[i].indentItemId)) || row)
        : fresh,
    );
    // By vendor: each item keeps its own vendor — there is no single PO vendor.
    if (groupMode) return;
    // Items fixed to one vendor (approved quotation / Pending-for-PO pick) fill the
    // Vendor field with it; the field stays locked while they are selected.
    const fixed = fixedVendorOf(vals);
    if (
      fixed &&
      !fixed.conflict &&
      String(vendor?._id || "") !== fixed.vendorId
    ) {
      applyVendor(
        vendorOptions.find((o) => String(o._id) === fixed.vendorId) || {
          _id: fixed.vendorId,
          name: fixed.vendorName,
        },
      );
    }
  };

  // Assigned Vendor picked: carry that vendor and all its eligible items (in the
  // dropdown's scope) into the form. '' goes back to choosing items manually and
  // keeps the current selection.
  const chooseAssignedVendor = (id) => {
    if (!id) {
      setAssignedVendorId("");
      return;
    }
    applyApprovedItems(
      assignedVendors.find((g) => g.vendorId === id)?.items || [],
      id,
    );
  };

  // Preset indent (opened from Indent Detail / list / My FMS Tasks): pre-select all
  // of that indent's approved items once the fresh list loads — every vendor's,
  // each grouped under its vendor below. Runs once per open.
  // `presetItemIds` (PO list's Pending for PO rows) narrows it to those items — with no
  // preset indent they may come from several indents (several selected rows).
  const presetAppliedRef = useRef(false);
  useEffect(() => {
    if (!open) {
      presetAppliedRef.current = false;
      return;
    }
    if (!approvedItemMode || (!presetIndent?._id && !presetItemIds?.length) || presetAppliedRef.current)
      return;
    if (!approvedItemOptions.length || approvedItemsFetching) return;
    const wanted = presetItemIds?.length
      ? new Set(presetItemIds.map(String))
      : null;
    const mine = approvedItemOptions.filter(
      (o) =>
        (!presetIndent?._id || String(o.indentId) === String(presetIndent._id)) &&
        (!wanted || wanted.has(String(o.indentItemId))) &&
        !itemVendorBlock(o),
    );
    presetAppliedRef.current = true;
    if (mine.length) applyApprovedItems(mine, "");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    open,
    approvedItemMode,
    presetIndent,
    presetItemIds,
    approvedItemOptions,
    approvedItemsFetching,
  ]);

  // OTHER format: the vendor rate of every line, from the server's own lookup
  // (vendor + SKU + name + unit — never another vendor's, unit's or item's rate).
  // Re-asked whenever the vendor, the item or its unit changes; no page refresh.
  // Answers are applied by row id and only while the row still asks that question.
  // One independent request per line (not one lazy-query trigger: calling that again
  // supersedes the call before it, which would drop all but the last line's answer).
  // By vendor (groupMode): each item asks ITS OWN vendor — the one fixed for it
  // (approved quotation / Pending for PO) or the one picked here for an item that
  // has none. Every item goes on its vendor's PO; a pick stays on the form only.
  const vendorById = useMemo(
    () => new Map(vendorOptions.map((v) => [String(v._id), v])),
    [vendorOptions],
  );
  const approvedById = useMemo(
    () =>
      new Map(selectedApprovedItems.map((o) => [String(o.indentItemId), o])),
    [selectedApprovedItems],
  );
  // Approved with the quotation (Step 1.3): the PO must use that vendor.
  const isLockedItem = (row) => isLockedRow(approvedById.get(String(row.indentItemId)));
  // A vendor picked earlier on a Quote Required = No item: the form starts from it, the user may change it.
  const isPreselectedItem = (row) => isPreselectedRow(approvedById.get(String(row.indentItemId)));
  // The vendor an item is grouped under (= the vendor of its PO). Only an EXPLICIT choice ever gives an item a
  // vendor: the one approved with its quotation, the user's own pick on this form (even "none yet" after
  // Change vendor), or the Quote Required = No preselection. Never inferred from a quotation or the history.
  const vendorKeyOf = (row) => {
    const id = String(row.indentItemId);
    const o = approvedById.get(id);
    if (isLockedRow(o)) return String(o.vendorId);
    if (Object.prototype.hasOwnProperty.call(itemVendorPicks, id)) return itemVendorPicks[id] || "";
    if (isPreselectedRow(o)) return String(o.vendorId);
    return "";
  };
  // By vendor: the name of the vendor an item is grouped under ("" = none yet) — it decides the PO's format.
  const rowVendorNameOf = (row) => {
    const key = vendorKeyOf(row);
    if (!key) return "";
    const o = approvedById.get(String(row.indentItemId));
    return vendorById.get(key)?.name || (o && String(o.vendorId) === key ? o.vendorName : "") || "";
  };
  // By vendor: an item on a Jindal card is a JSL line (grade / width / finish / discounts), not an OTHER one.
  const isJslRow = (row) => groupMode && groupFormatOf(rowVendorNameOf(row)) === "JSL";
  // The vendor whose rate a row fetches: its own by vendor, else the PO's vendor. A Jindal row has no Vendor
  // Master rate lookup — its base rate comes from the Jindal catalog (JSL rows), exactly as on the JSL form.
  const rateVendorOf = (row) =>
    groupMode
      ? isJslRow(row) ? "" : vendorKeyOf(row)
      : vendor?._id ? String(vendor._id) : "";
  const dispatch = useDispatch();
  const lookupRate = (params) =>
    dispatch(
      procurementApi.endpoints.getVendorRate.initiate(params, {
        subscribe: false,
        forceRefetch: true,
      }),
    );
  const [rateRetry, setRateRetry] = useState(0);
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const lookupSig = useMemo(
    () =>
      poFormatType === "JSL"
        ? ""
        : items
            .map((it) => `${it.rid || ""}:${lookupKeyOf(rateVendorOf(it), it)}`)
            .join("§"),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [items, vendor?._id, poFormatType, groupMode, approvedById, itemVendorPicks, vendorById],
  );
  const sentRates = useRef(new Set()); // rid:key of the requests already out
  useEffect(() => {
    if (!open || poFormatType === "JSL") return undefined;
    // 1) At once: a row whose vendor / item / unit changed gives up the old answer
    //    (never show or keep the previous vendor's rate while the new one loads).
    const ask = new Set();
    const reset = new Set();
    itemsRef.current.forEach((it) => {
      if (!it.rid) return;
      const key = lookupKeyOf(rateVendorOf(it), it);
      if (!key) {
        if (it.rateLookup) reset.add(it.rid);
        return;
      }
      if (it.rateLookup?.key !== key) ask.add(it.rid);
    });
    if (ask.size || reset.size) {
      setItems((cur) =>
        cur.map((it) => {
          if (ask.has(it.rid))
            return startLookup(it, lookupKeyOf(rateVendorOf(it), it), {
              lockRates,
            });
          if (reset.has(it.rid)) return resetLookup(it, { lockRates });
          return it;
        }),
      );
    }
    // 2) After a short pause (a SKU typed by hand is asked once, not per keystroke):
    //    send the request of every row still waiting for its answer.
    const timer = setTimeout(() => {
      itemsRef.current.forEach((it) => {
        const vendorId = rateVendorOf(it);
        const key = lookupKeyOf(vendorId, it);
        if (
          !it.rid ||
          !key ||
          it.rateLookup?.key !== key ||
          it.rateLookup.status !== LOOKUP.LOADING
        )
          return;
        const tag = `${it.rid}:${key}`;
        if (sentRates.current.has(tag)) return;
        sentRates.current.add(tag);
        (async () => {
          let res = null;
          let err = null;
          try {
            res = await lookupRate(lookupParams(vendorId, it)).unwrap();
          } catch (e) {
            err = e;
          }
          sentRates.current.delete(tag);
          setItems((cur) =>
            cur.map((row) =>
              row.rid === it.rid
                ? applyAnswer(row, key, answerOf(res?.data, err), res?.data)
                : row,
            ),
          );
        })();
      });
    }, 200);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, poFormatType, lockRates, lookupSig, rateRetry]);
  const retryRates = () => {
    setItems((cur) =>
      cur.map((it) =>
        it.rateLookup?.status === LOOKUP.ERROR
          ? { ...it, rateLookup: undefined }
          : it,
      ),
    );
    setRateRetry((n) => n + 1);
  };

  const setItem = (idx, patch) =>
    setItems((cur) =>
      cur.map((it, i) => (i === idx ? { ...it, ...patch } : it)),
    );
  const addItem = () => setItems((cur) => [...cur, emptyItemFor(poFormatType)]);
  const removeItem = (idx) =>
    setItems((cur) =>
      cur.length > 1
        ? cur.filter((_, i) => i !== idx)
        : [emptyItemFor(poFormatType)],
    );
  // Approved-item rows: drop the row AND its picker selection (preserve other edits).
  const removeApprovedRow = (idx) => {
    const target = items[idx];
    setSelectedApprovedItems((cur) =>
      cur.filter(
        (o) => String(o.indentItemId) !== String(target?.indentItemId),
      ),
    );
    setItems((cur) => cur.filter((_, i) => i !== idx));
  };
  // ── New PO by vendor (groupMode) ───────────────────────────────────────────
  // (vendorById / approvedById / vendorKeyOf are declared above the rate lookup.)
  // One group (= one PO) per vendor, by name; items with no vendor yet come last.
  const vendorGroups = (() => {
    if (!groupMode) return [];
    const byKey = new Map();
    items.forEach((it, idx) => {
      if (!it.indentItemId) return;
      const key = vendorKeyOf(it);
      if (!byKey.has(key)) {
        const o = approvedById.get(String(it.indentItemId));
        const v = key
          ? vendorById.get(key) || { _id: key, name: o?.vendorName || "" }
          : null;
        byKey.set(key, { key, vendor: v, rows: [] });
      }
      byKey.get(key).rows.push({ it, idx });
    });
    return [...byKey.values()].sort(
      (a, b) =>
        (a.key ? 0 : 1) - (b.key ? 0 : 1) ||
        String(a.vendor?.name || "").localeCompare(
          String(b.vendor?.name || ""),
        ),
    );
  })();
  const poGroups = vendorGroups.filter((g) => g.key);
  const unassignedGroup = vendorGroups.find((g) => !g.key) || null;
  // Each card is a PO in its OWN vendor's format: Jindal → JSL, any other vendor → OTHER.
  const groupFormat = (g) => groupFormatOf(g.vendor?.name);

  // By vendor: a row that lands on a Jindal card gets its JSL fields once — grade / width / finish read from the
  // item name + the catalog notes, base rate + unit from the Jindal catalog (the single-vendor JSL form's own
  // rules). Nothing is made up: what cannot be read stays blank for the user, discounts start empty, and what the
  // user typed is never overwritten (the catalog arriving late only fills a still-empty base rate, once).
  useEffect(() => {
    if (!open || !groupMode) return;
    setItems((cur) => {
      let changed = false;
      const next = cur.map((it) => {
        if (!it.indentItemId || !isJslRow(it)) return it;
        const products = vendorById.get(vendorKeyOf(it))?.products || jslProducts();
        const match = matchVendorProduct(products, { skuCode: it.skuCode, itemName: it.itemName });
        if (!it.jslInit) {
          changed = true;
          const o = approvedById.get(String(it.indentItemId));
          const spec = parseJslSpec(it.itemName, match?.notes);
          const rate = Number(match?.rate);
          return {
            ...it,
            jslInit: true,
            grade: spec.grade || it.itemName || "",
            width: spec.width,
            finish: spec.finish,
            baseRate: rate > 0 ? match.rate : "",
            upfrontDiscount: "",
            bonanzaDiscount: "",
            jslUnit: match?.unit || o?.unit || "Kgs",
            jslCatalogRate: rate > 0,
            jslRateDone: products.length > 0,
          };
        }
        if (!it.jslRateDone && products.length) {
          changed = true;
          const rate = Number(match?.rate);
          return {
            ...it,
            jslRateDone: true,
            ...(it.baseRate === "" && rate > 0 ? { baseRate: match.rate, jslCatalogRate: true } : {}),
          };
        }
        return it;
      });
      return changed ? next : cur;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, groupMode, items, vendorOptions, itemVendorPicks, selectedApprovedItems]);

  // A vendor's PO details: its own once edited, else from the Vendor Master
  // (default lead time → delivery date, credit period → payment terms). Delivery
  // Terms, Remarks and Terms & Conditions start blank / at the default for EVERY
  // vendor — nothing typed for one vendor's PO carries over to another's.
  const vendorTermsDefault = (v) => ({
    deliveryTerms: "",
    remarks: "",
    terms: { text: "", edited: false },
    ...inheritVendorLead(
      { poDate: header.poDate, ...EMPTY_DELIVERY },
      vendorLeadDays(v),
    ),
    creditPeriod: v?.creditPeriodDays ?? 0,
    paymentTerms: v?.creditPeriodDays
      ? `${v.creditPeriodDays} days credit`
      : "",
  });
  const termsOfGroup = (g) => ({
    ...(vendorTerms[g.key] || vendorTermsDefault(g.vendor)),
    poDate: header.poDate,
  });
  const setGroupTerms = (g, change) =>
    setVendorTerms((m) => ({
      ...m,
      [g.key]: change({
        ...(m[g.key] || vendorTermsDefault(g.vendor)),
        poDate: header.poDate,
      }),
    }));
  // The PO Date is shared: each vendor's own dates follow it.
  const changePoDate = (val) => {
    setHeader((h) => setPoDate(h, val));
    if (groupMode)
      setVendorTerms((m) =>
        Object.fromEntries(
          Object.entries(m).map(([k, t]) => [k, setPoDate(t, val)]),
        ),
      );
  };

  // Pick (or clear) the vendor of an item that has none; its rate then comes from
  // that vendor's catalog.
  const pickItemVendor = (row, vendorId) => {
    const id = String(row.indentItemId);
    setItemVendorPicks((m) => ({ ...m, [id]: vendorId || "" }));
    setItems((cur) =>
      cur.map((it) =>
        String(it.indentItemId) === id
          ? {
              ...it,
              rate: "",
              autoRate: undefined,
              autoGst: undefined,
              rateMatched: undefined,
              manual: false,
              rateEdited: false,
              rateChangeReason: "",
            }
          : it,
      ),
    );
  };
  // NO automatic vendor: an item with no vendor chosen stays under "No vendor yet" until the user picks one —
  // even when it has exactly one previous vendor or a quotation names one. (The form used to start such an
  // item on its only eligible vendor, which made an unselected vendor look selected.)

  // "Create vendor & rate" for an item: the created / completed vendor is picked for it.
  const [addVendorFor, setAddVendorFor] = useState(null);

  // Switching format keeps the selected approved items and just remaps the rows to
  // the new shape (OTHER ⇄ JSL) — no reset, no page reload. JSL also drops any
  // multi-vendor approved selection (JSL always uses Jindal, auto-selected by the
  // JSL effect). In edit mode this control isn't shown.
  const applyFormat = (next) => {
    if (next === poFormatType) return;
    builtJslIndentRef.current = "__none__";
    setIndent(null);
    if (next === "JSL") {
      setApprovedVendors([]);
      setApprovedVendorId("");
    }
    setPoFormatType(next);
    // Rows are rebuilt in the new shape; the quantity already entered for an item carries over, and so does
    // anything typed for the JSL fields (grade / width / finish / base rate / discounts) — a flip loses nothing.
    const prevRows = new Map(
      items.filter((it) => it.indentItemId).map((it) => [String(it.indentItemId), it]),
    );
    setItems(
      buildRowsFromApproved(selectedApprovedItems, next).map((row) => {
        const prev = row.indentItemId ? prevRows.get(String(row.indentItemId)) : null;
        return prev
          ? carryJslFields(prev, poFormatType, { ...row, quantity: prev.quantity }, next)
          : row;
      }),
    );
    // Terms left at the old format's default follow the new format's default.
    if (terms.edited && terms.text === termsDefaults?.[poFormatType])
      setTerms({ text: "", edited: false });
  };
  // The PO Format dropdown: a manual choice, kept for as long as the form stays open.
  const handleFormatChange = (next) => {
    setFormatManual(true);
    applyFormat(next);
  };

  // New PO: the format follows the vendor. Every selected item going to Jindal → JSL; anything else → Other.
  // Re-evaluated as items are picked and vendors chosen or changed (a quotation-locked vendor, a Quote Required = No
  // preselection, or the user's own pick). A vendor locked by an approved quotation is never changed here, and the
  // server still refuses a JSL PO on a non-Jindal vendor. Edit / revise keep the PO's saved format.
  const autoFormat =
    approvedItemMode && !formatManual
      ? autoPoFormatOf(selectedApprovedItems, itemVendorPicks, (id, row) =>
          vendorById.get(String(id))?.name || (String(row.vendorId) === String(id) ? row.vendorName : ""),
        )
      : null;
  useEffect(() => {
    if (!open || !autoFormat || autoFormat === poFormatType) return;
    applyFormat(autoFormat);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, autoFormat, poFormatType]);
  const isJsl = poFormatType === "JSL";
  const defaultTerms = termsDefaults?.[poFormatType] || "";
  const effectiveTerms = terms.edited ? terms.text : defaultTerms;
  const saveTerms = (text) => {
    setTerms({ text, edited: text !== defaultTerms });
    setTermsOpen(false);
  };

  // Why the selected items can't go on this PO's vendor ('' = they can). Only a vendor approved WITH the
  // quotation holds the PO (fixedVendor); a Quote Required = No preselection does not. JSL is always Jindal.
  const vendorConflict = (() => {
    if (!fixedVendor) return "";
    if (fixedVendor.conflict)
      return `The selected items are fixed to different vendors (${fixedVendor.vendors.join(", ")}) — raise one PO per vendor.`;
    const jindal = isJsl ? findJslVendor(vendorOptions) : null;
    if (jindal && String(jindal._id) !== fixedVendor.vendorId) {
      return `The selected item(s) must be bought from "${fixedVendor.vendorName}" — a JSL PO is always ${JSL_VENDOR_NAME}. Use the Other format.`;
    }
    return "";
  })();

  // A Jindal card's line: JSL value (qty × final price) and its GST @ 18%.
  const jslCardLine = (it) => {
    const { value } = jslLineCalc(it);
    const tax = (value * JSL_GST) / 100;
    return { taxable: value, tax, total: value + tax };
  };

  const totals = useMemo(() => {
    if (isJsl) {
      const taxable = items.reduce((s, it) => s + jslLineCalc(it).value, 0);
      const tax = (taxable * JSL_GST) / 100;
      return { taxable, tax, grand: taxable + tax };
    }
    const t = items.reduce(
      (acc, it) => {
        // By vendor, a Jindal card's line is a JSL line: value × (1 + 18%).
        const { taxable, tax } = isJslRow(it)
          ? jslCardLine(it)
          : lineCalc(it);
        return { taxable: acc.taxable + taxable, tax: acc.tax + tax };
      },
      { taxable: 0, tax: 0 },
    );
    return { ...t, grand: t.taxable + t.tax };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, isJsl, groupMode, itemVendorPicks, vendorById]);

  const deliveryError = deliveryErrors(header);
  // Says when the Lead Time is the vendor's default, or what that default is
  // when the user's own value differs from it.
  const leadHint =
    header.leadSource === "VENDOR"
      ? "From vendor master"
      : vendorDefaultLead != null &&
          parseLeadDays(header.leadTime) !== vendorDefaultLead
        ? `Vendor default: ${vendorDefaultLead} day${vendorDefaultLead === 1 ? "" : "s"}`
        : "";

  const validItems = isJsl
    ? items.filter(
        (it) =>
          Number(it.quantity) > 0 &&
          (it.grade?.trim() || it.finish?.trim() || it.width?.trim()),
      )
    : items.filter((it) => it.itemName?.trim() && Number(it.quantity) > 0);

  const rateChangeCount = isJsl
    ? 0
    : validItems.filter((it) => rateChangeOf(it).needsReason).length;
  const unitChangeCount = isJsl
    ? 0
    : validItems.filter((it) => { const c = rateChangeOf(it); return c.needsReason && c.unitChange; }).length;

  // One OTHER line as the server takes it.
  const otherLinePayload = (it) => ({
    itemName: it.itemName.trim(),
    skuCode: it.skuCode?.trim() || "",
    skuId: it.skuId || undefined,
    hsn: it.hsn?.trim() || "",
    indentId: it.indentId || undefined,
    indentNumber: it.indentNumber || "",
    indentItemId: it.indentItemId || undefined,
    indentItemDisplayNumber: it.indentItemDisplayNumber || "",
    quantity: Number(it.quantity),
    unit: toKgsUnit(it.unit) || "Pcs",
    rate: Number(it.rate) || 0,
    gstRate: Number(it.gstRate) || 0,
    rateSource: rateSourceOf(it),
    rateChangeReason: String(it.rateChangeReason || "").trim(),
  });

  // Shared PO payload (vendor snapshot + terms + items) used by save AND preview.
  const buildPayload = () => ({
    vendorId: vendor?._id,
    poFormatType,
    poDate: header.poDate,
    expectedDeliveryDate: header.expectedDeliveryDate,
    vendorName: vendor?.name || "",
    vendorGST: vendor?.gstNo || "",
    vendorPAN: vendor?.panNo || "",
    vendorAddress: vendor?.location || vendor?.address || "",
    vendorEmail: vendor?.email || "",
    vendorPhone: vendor?.phone || "",
    deliveryTerms: header.deliveryTerms.trim(),
    paymentTerms: header.paymentTerms.trim(),
    // Days only — the server checks it against the dates and stores its text.
    leadTimeDays: parseLeadDays(header.leadTime),
    creditPeriod: Number(header.creditPeriod) || 0,
    remarks: header.remarks.trim(),
    // Blank = the format's default (the server stores it on save).
    termsAndConditions: terms.edited ? terms.text : "",
    items: validItems.map((it) =>
      isJsl ? jslLinePayload(it, it.unit || "Kgs") : otherLinePayload(it),
    ),
  });

  // By vendor: one vendor's PO — its own vendor, delivery date, payment terms,
  // Delivery Terms, Remarks, Terms & Conditions and items; only the PO Date is shared.
  const groupPayload = (g) => {
    const t = termsOfGroup(g);
    const v = g.vendor || {};
    return {
      vendorId: v._id,
      // The card's own vendor decides: Jindal → JSL (JSL lines below), any other vendor → OTHER. The server
      // holds the same rule (a JSL PO only on Jindal, a Jindal PO only in JSL).
      poFormatType: groupFormat(g),
      poDate: header.poDate,
      expectedDeliveryDate: t.expectedDeliveryDate,
      vendorName: v.name || "",
      vendorGST: v.gstNo || "",
      vendorPAN: v.panNo || "",
      vendorAddress: v.location || v.address || "",
      vendorEmail: v.email || "",
      vendorPhone: v.phone || "",
      deliveryTerms: String(t.deliveryTerms || "").trim(),
      paymentTerms: String(t.paymentTerms || "").trim(),
      leadTimeDays: parseLeadDays(t.leadTime),
      creditPeriod: Number(t.creditPeriod) || 0,
      remarks: String(t.remarks || "").trim(),
      termsAndConditions: t.terms?.edited ? t.terms.text : "",
      items:
        groupFormat(g) === "JSL"
          ? g.rows
              .map(({ it }) => it)
              .filter((it) => Number(it.quantity) > 0 && hasJslSpec(it))
              .map((it) => jslLinePayload(it, it.jslUnit || "Kgs"))
          : g.rows
              .map(({ it }) => it)
              .filter((it) => it.itemName?.trim() && Number(it.quantity) > 0)
              .map(otherLinePayload),
    };
  };

  // Why a vendor's PO can't be saved yet ('' = it can).
  const groupProblem = (g) => {
    const t = termsOfGroup(g);
    const name = g.vendor?.name || "Vendor";
    const rows = g.rows.map(({ it }) => it);
    const jsl = groupFormat(g) === "JSL";
    const de = deliveryErrors(t);
    if (de.edd) return `${name}: Expected Delivery Date — ${de.edd}`;
    if (de.lead) return `${name}: Lead Time — ${de.lead}`;
    if (!rows.some((it) => it.itemName?.trim() && Number(it.quantity) > 0))
      return `${name}: add a quantity`;
    if (jsl) {
      // A Jindal PO: the single-vendor JSL form's rules — every line with a quantity needs its spec, amounts are
      // numbers (no rate-change reasons here: JSL lines are not priced from the Vendor Master).
      const bad = rows.map(jslRowProblem).find(Boolean);
      if (bad) return `${name}: ${bad}`;
      if (!rows.some((it) => Number(it.quantity) > 0 && hasJslSpec(it)))
        return `${name}: enter the Grade, Width or Finish and a quantity`;
      const over = rows.find((it) => Number(it.quantity) > Number(it.approvedQuantity || 0));
      return over
        ? `Qty for "${over.itemName}" cannot exceed approved ${over.approvedQuantity}`
        : "";
    }
    const noReason = rows.find(
      (it) =>
        Number(it.quantity) > 0 &&
        rateChangeOf(it).needsReason &&
        !String(it.rateChangeReason || "").trim(),
    );
    if (noReason)
      return `Give a reason for changing the ${rateChangeOf(noReason).unitChange ? "unit" : "rate"} of "${noReason.itemName}" — it goes to ${rateChangeOf(noReason).unitChange ? "Purchase Approval" : "Rate Change Approvals"}`;
    const badQty = rows.find(
      (it) => Number(it.quantity) > Number(it.approvedQuantity || 0),
    );
    if (badQty)
      return `Qty for "${badQty.itemName}" cannot exceed approved ${badQty.approvedQuantity}`;
    return "";
  };

  // Preview PDF — render a temporary PDF from the current form (or, by vendor, one
  // vendor's PO), no DB save.
  const handlePreview = async (group = null) => {
    // By vendor: a Jindal card whose JSL data is incomplete / invalid says why instead of previewing a half PO.
    if (group && groupFormat(group) === "JSL") {
      const bad = group.rows.map(({ it }) => jslRowProblem(it)).find(Boolean);
      if (bad) {
        enqueueSnackbar(`${group.vendor?.name || "Vendor"}: ${bad}`, { variant: "warning" });
        return;
      }
    }
    const body = group ? groupPayload(group) : buildPayload();
    if (body.items.length === 0) {
      enqueueSnackbar(
        (group ? groupFormat(group) === "JSL" : isJsl)
          ? "Add at least one item with grade and quantity to preview"
          : "Add at least one item to preview",
        { variant: "warning" },
      );
      return;
    }
    try {
      const blob = await previewPdf(body).unwrap();
      // Guard against an error body that slipped through as JSON instead of a PDF.
      if (!(blob instanceof Blob) || blob.type === "application/json") {
        throw new Error("Preview did not return a PDF");
      }
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      const url = URL.createObjectURL(blob);
      setPreviewUrl(url);
      setPreviewOpen(true);
    } catch (err) {
      enqueueSnackbar(
        err?.data?.message || err?.message || "Failed to generate PDF preview",
        { variant: "error" },
      );
    }
  };

  const closePreview = () => {
    setPreviewOpen(false);
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
      setPreviewUrl("");
    }
  };

  // By vendor: one PO per vendor, created one after another. A vendor whose PO is
  // refused keeps its items on the form (with the reason); created ones leave it.
  const submitByVendor = async (saveMode, confirmed = false) => {
    // One run at a time: a second click / Enter while the POs are being created must not start them again.
    if (submittingRef.current) return;
    const warn = (msg) => enqueueSnackbar(msg, { variant: "warning" });
    if (!selectedApprovedItems.length || !vendorGroups.length) {
      warn("Select at least one approved item");
      return;
    }
    const blocked = selectedApprovedItems.find((o) => itemVendorBlock(o));
    if (blocked) {
      warn(`${blocked.indentItemDisplayNumber}: ${itemVendorBlock(blocked)}`);
      return;
    }
    if (unassignedGroup) {
      warn(
        `Pick a vendor for "${unassignedGroup.rows[0].it.itemName}" — or remove it`,
      );
      return;
    }
    const problem = poGroups.map(groupProblem).find(Boolean);
    if (problem) {
      warn(problem);
      return;
    }
    // Vendor rates must be in before saving, and a line a vendor prices in another
    // unit / twice cannot be saved (same rules as the single-vendor form). Jindal cards are JSL lines:
    // no Vendor Master rate lookup (their base rate is typed / from the Jindal catalog).
    const lines = poGroups
      .filter((g) => groupFormat(g) !== "JSL")
      .flatMap((g) => g.rows.map(({ it }) => it));
    if (lines.some((it) => awaitsRate(it, vendorKeyOf(it)))) {
      enqueueSnackbar(
        "Still fetching the vendor rates — try again in a moment",
        { variant: "info" },
      );
      return;
    }
    const blockedLine = lines.find((it) => lookupBlock(it));
    if (blockedLine) {
      warn(lookupBlock(blockedLine));
      return;
    }
    // Submitting (or the MD's direct save) is reviewed first: every PO it raises.
    if (saveMode !== "DRAFT" && !confirmed) {
      setReview({ saveMode });
      return;
    }
    setReview(null);

    const direct = saveMode === "DIRECT" && canDirectSave;
    const sendMode = direct ? "DIRECT" : saveMode === "SUBMIT" ? "SUBMIT" : "DRAFT";
    const created = [];
    const failed = [];
    setPendingMode(saveMode);
    submittingRef.current = true;
    try {
      for (const g of poGroups) {
        try {
          const res = await createFromItemsQuiet({
            ...groupPayload(g),
            saveMode: sendMode,
          }).unwrap();
          created.push({ g, po: res?.data });
        } catch (err) {
          failed.push({
            g,
            message: err?.data?.message || "Failed to save purchase order",
          });
        }
      }
    } finally {
      submittingRef.current = false;
    }
    // One refresh for all the POs just saved.
    if (created.length) dispatch(procurementApi.util.invalidateTags(PO_CREATED_TAGS));
    setPendingMode("");

    if (created.length) {
      const list = created
        .map(
          ({ g, po: saved }) => `${poDisplayNumber(saved)} (${g.vendor?.name})`,
        )
        .join(", ");
      const approved = created.every(
        ({ po: saved }) => saved?.approvalStatus === "APPROVED",
      );
      const what = created.length === 1 ? "PO" : `${created.length} POs`;
      enqueueSnackbar(
        approved
          ? `${what} created — approved and ready to release: ${list}`
          : sendMode === "DRAFT"
            ? `${what} saved as draft — not yet sent: ${list}`
            : `${what} sent — ${created.filter(({ po: saved }) => saved?.approvalStatus !== "APPROVED").length} wait for approval first (new vendor or a rate change), the rest are ready to release: ${list}`,
        { variant: direct && !approved ? "warning" : "success" },
      );
      const rateChanges = created
        .filter(({ g }) => groupFormat(g) !== "JSL")
        .flatMap(({ g }) => g.rows)
        .filter(({ it }) => rateChangeOf(it).needsReason).length;
      const unitChanges = created
        .filter(({ g }) => groupFormat(g) !== "JSL")
        .flatMap(({ g }) => g.rows)
        .filter(({ it }) => { const c = rateChangeOf(it); return c.needsReason && c.unitChange; }).length;
      if (rateChanges && !approved) {
        enqueueSnackbar(
          `${changeNoun(rateChanges, unitChanges)} sent to Rate Change Approvals`,
          { variant: "info" },
        );
      }
    }
    failed.forEach(({ g, message }) =>
      enqueueSnackbar(`${g.vendor?.name}: ${message}`, { variant: "error" }),
    );
    if (!failed.length) {
      onClose?.(true, created.length === 1 ? created[0].po : undefined);
      return;
    }
    if (created.length) {
      const done = new Set(
        created.flatMap(({ g }) =>
          g.rows.map(({ it }) => String(it.indentItemId)),
        ),
      );
      setSelectedApprovedItems((cur) =>
        cur.filter((o) => !done.has(String(o.indentItemId))),
      );
      setItems((cur) => cur.filter((it) => !done.has(String(it.indentItemId))));
    }
  };

  // saveMode: 'DRAFT' (default) | 'SUBMIT' (submit for approval) | 'DIRECT' (MD:
  // create + approve). Editing: 'DRAFT' saves, 'SUBMIT' saves and submits a draft
  // not yet submitted. Submit / Direct open the review first (`confirmed` after it).
  const handleSubmit = async (saveMode = "DRAFT", { confirmed = false } = {}) => {
    if (groupMode) {
      await submitByVendor(saveMode, confirmed);
      return;
    }
    if (!vendor?._id) {
      enqueueSnackbar("Vendor is mandatory", { variant: "warning" });
      return;
    }
    if (!header.expectedDeliveryDate) {
      enqueueSnackbar("Expected Delivery Date is required", {
        variant: "warning",
      });
      return;
    }
    if (deliveryError.edd) {
      enqueueSnackbar(`Expected Delivery Date: ${deliveryError.edd}`, {
        variant: "warning",
      });
      return;
    }
    if (deliveryError.lead) {
      enqueueSnackbar(`Lead Time: ${deliveryError.lead}`, {
        variant: "warning",
      });
      return;
    }
    if (vendorConflict) {
      enqueueSnackbar(vendorConflict, { variant: "warning" });
      return;
    }
    if (approvedItemMode) {
      if (!selectedApprovedItems.length) {
        enqueueSnackbar("Select at least one approved item", {
          variant: "warning",
        });
        return;
      }
      const blocked = selectedApprovedItems.find((o) => itemVendorBlock(o));
      if (blocked) {
        enqueueSnackbar(
          `${blocked.indentItemDisplayNumber}: ${itemVendorBlock(blocked)}`,
          { variant: "warning" },
        );
        return;
      }
    } else if (!isEdit && !isRevise && !indent?._id) {
      enqueueSnackbar("Select an approved indent first", {
        variant: "warning",
      });
      return;
    }
    if (validItems.length === 0) {
      enqueueSnackbar(
        isJsl
          ? "Add at least one item with grade and quantity"
          : "Add at least one item with quantity",
        { variant: "warning" },
      );
      return;
    }
    // The vendor rates must be in before saving: a rate fetched late would be
    // compared against nothing, and a line the vendor prices in another unit /
    // twice cannot be saved at all (the server refuses it with the same words).
    if (!isJsl) {
      if (validItems.some((it) => awaitsRate(it, vendor?._id))) {
        enqueueSnackbar(
          "Still fetching the vendor rates — try again in a moment",
          { variant: "info" },
        );
        return;
      }
      const blockedLine = validItems.find((it) => lookupBlock(it));
      if (blockedLine) {
        enqueueSnackbar(lookupBlock(blockedLine), { variant: "warning" });
        return;
      }
    }
    // A changed rate goes to Rate Change Approvals and needs a reason.
    if (!isJsl) {
      const noReason = validItems.find(
        (it) =>
          rateChangeOf(it).needsReason &&
          !String(it.rateChangeReason || "").trim(),
      );
      if (noReason) {
        enqueueSnackbar(
          `Give a reason for changing the ${rateChangeOf(noReason).unitChange ? "unit" : "rate"} of "${noReason.itemName}" — it goes to ${rateChangeOf(noReason).unitChange ? "Purchase Approval" : "Rate Change Approvals"}`,
          { variant: "warning" },
        );
        return;
      }
    }
    // Item-picker qty must stay within the approved quantity.
    if (approvedItemMode) {
      const badQty = validItems.find(
        (it) => Number(it.quantity) > Number(it.approvedQuantity || 0),
      );
      if (badQty) {
        enqueueSnackbar(
          `Qty for "${badQty.itemName}" cannot exceed approved ${badQty.approvedQuantity}`,
          { variant: "warning" },
        );
        return;
      }
    }

    if (saveMode !== "DRAFT" && !confirmed) {
      setReview({ saveMode });
      return;
    }
    setReview(null);
    const payload = buildPayload();
    const direct = isCreate && saveMode === "DIRECT" && canDirectSave;
    const sendMode = direct ? "DIRECT" : saveMode === "SUBMIT" ? "SUBMIT" : "DRAFT";
    // A direct save comes back APPROVED with its final number; if the server's
    // approval step didn't go through, the PO is still saved as a draft.
    const notifyCreated = (saved) => {
      if (saved?.approvalStatus === "APPROVED") {
        enqueueSnackbar(
          `PO ${poDisplayNumber(saved)} sent for PO release — ready to release to the supplier`,
          { variant: "success" },
        );
      } else if (direct) {
        enqueueSnackbar(
          `PO ${poDisplayNumber(saved)} saved as draft — approve it from the PO detail`,
          { variant: "warning" },
        );
      } else if (sendMode === "SUBMIT") {
        enqueueSnackbar(
          `PO ${poDisplayNumber(saved)} sent — it waits for approval first (new vendor, or a rate change to approve)`,
          { variant: "success" },
        );
      } else {
        enqueueSnackbar(
          `PO ${poDisplayNumber(saved)} saved as draft — send it for PO release when it is ready`,
          { variant: "success" },
        );
      }
    };

    setPendingMode(saveMode);
    try {
      let created;
      if (isRevise) {
        // New draft PO from the cancelled one — source indents derived server-side.
        const res = await revisePo({ id: reviseFrom._id, ...payload, saveMode: sendMode === "SUBMIT" ? "SUBMIT" : "DRAFT" }).unwrap();
        enqueueSnackbar(
          sendMode === "SUBMIT"
            ? `Revised PO ${poDisplayNumber(res?.data || {})} ${res?.data?.approvalStatus === "APPROVED" ? "sent for PO release" : "sent — it waits for approval first"}`
            : `Revised PO ${poDisplayNumber(res?.data)} saved as draft`,
          { variant: "success" },
        );
        created = res?.data;
      } else if (isEdit) {
        const submitting = sendMode === "SUBMIT" && awaitsSubmission(po);
        await updatePo({ id: po._id, ...payload, ...(submitting ? { submit: true } : {}) }).unwrap();
        enqueueSnackbar(
          submitting ? "Purchase order updated and sent for PO release" : "Purchase order updated",
          { variant: "success" },
        );
      } else if (approvedItemMode) {
        // Item-wise: one vendor, hand-picked approved items (source indents derived).
        const res = await createFromItems({
          ...payload,
          saveMode: sendMode,
        }).unwrap();
        notifyCreated(res?.data);
        created = res?.data;
      } else {
        const res = await createPo({
          ...payload,
          indentId: indent._id,
          saveMode: sendMode,
        }).unwrap();
        notifyCreated(res?.data);
        created = res?.data;
      }
      if (rateChangeCount > 0 && !(created?.approvalStatus === "APPROVED")) {
        enqueueSnackbar(
          `${changeNoun(rateChangeCount, unitChangeCount)} sent to Rate Change Approvals`,
          { variant: "info" },
        );
      }
      // Second arg = the newly created/revised PO, so a caller that isn't
      // already on the PO list (e.g. a Quick Action) can open it.
      onClose?.(true, created);
    } catch (err) {
      enqueueSnackbar(err?.data?.message || "Failed to save purchase order", {
        variant: "error",
      });
    } finally {
      setPendingMode("");
    }
  };

  // One OTHER item row (Items table; by vendor, inside its vendor's group).
  // `extra` shows next to the item reference.
  const renderOtherRow = (it, idx, extra = null) => {
    const { taxable, tax, total } = lineCalc(it);
    // Came from an indent / has an item, but no Vendor-Master rate matched and none entered yet.
    const rateMissing =
      it.rateMatched === false &&
      Boolean(it.itemName) &&
      !(Number(it.rate) > 0);
    // Item Name & SKU are read-only for any known item (approved-item / indent / edit / revise);
    // only a brand-new blank "Add Item" row lets you type a name.
    const nameLocked = Boolean(it.fromApprovedItem || it.itemName);
    // Flag a user override of the auto-filled Vendor-Master rate/GST.
    const rateModified =
      (it.autoRate != null && Number(it.rate) !== Number(it.autoRate)) ||
      (it.autoGst != null && Number(it.gstRate) !== Number(it.autoGst));
    const rc = rateChangeOf(it);
    const rcStatus =
      !rc.needsReason && it.rateChangeRequestNumber
        ? RATE_STATUS[it.rateChangeStatus]
        : null;
    // The vendor-rate lookup for this line (same messages as the single-vendor
    // table): by vendor, each line asks its own vendor.
    const lk = it.rateLookup;
    const lkStatus = lk?.status;
    const rowVendorName = groupMode
      ? vendorById.get(vendorKeyOf(it))?.name ||
        approvedById.get(String(it.indentItemId))?.vendorName ||
        ""
      : vendor?.name || "";
    return (
      <Box
        key={idx}
        data-testid="po-line"
        data-sku={it.skuCode || ""}
        sx={{ display: "flex", flexDirection: "column", gap: 0.5 }}
      >
        <Box
          sx={{
            display: "grid",
            gridTemplateColumns: { xs: "1fr", md: OTHER_GRID },
            gap: 1,
            alignItems: "center",
            p: { xs: 1.5, md: 0.5 },
            px: { md: 1 },
            borderRadius: "10px",
            border: rateMissing ? "1px solid" : { xs: "1px solid", md: "none" },
            borderColor: rateMissing ? "warning.main" : "divider",
            bgcolor: rateMissing ? alpha("#f59e0b", 0.06) : "transparent",
            "&:hover": {
              bgcolor: rateMissing
                ? alpha("#f59e0b", 0.1)
                : alpha("#2563eb", 0.03),
            },
          }}
        >
          <Box sx={{ minWidth: 0 }}>
            {nameLocked ? (
              // Known item — name is read-only (no dropdown).
              <Typography
                variant="body2"
                fontWeight={600}
                sx={{ overflowWrap: "anywhere" }}
              >
                {it.itemName || "—"}
              </Typography>
            ) : (
              <Autocomplete
                freeSolo
                options={vendorProducts}
                getOptionLabel={(o) =>
                  typeof o === "string" ? o : o.productName || ""
                }
                value={it.itemName}
                onInputChange={(_e, v, reason) => {
                  if (reason === "input") setItem(idx, { itemName: v });
                }}
                onChange={(_e, val) => {
                  if (val && typeof val === "object") {
                    setItem(idx, {
                      itemName: val.productName,
                      skuCode: val.skuCode || "",
                      skuId: val.skuId || "",
                      rate: val.rate ?? it.rate,
                      unit: val.unit || it.unit,
                      gstRate: val.gstRate ?? it.gstRate,
                      hsn: val.hsn || "",
                      rateMatched: true,
                      manual: false,
                      rateEdited: false,
                      autoRate: val.rate ?? undefined,
                      autoGst: val.gstRate ?? undefined,
                    });
                  }
                }}
                renderInput={(params) => (
                  <TextField
                    {...params}
                    size="small"
                    placeholder="Item / vendor product"
                  />
                )}
              />
            )}
            <Box
              sx={{
                display: "flex",
                gap: 0.75,
                alignItems: "center",
                flexWrap: "wrap",
              }}
            >
              {it.indentItemDisplayNumber ? (
                <Typography
                  variant="caption"
                  sx={{ color: "primary.main", fontWeight: 700, pl: 0.5 }}
                >
                  {it.indentItemDisplayNumber}
                </Typography>
              ) : null}
              {extra}
              {rc.needsReason ? (
                <Chip
                  size="small"
                  label="Needs approval"
                  data-testid="po-rate-needs-approval"
                  sx={{
                    height: 18,
                    fontSize: "0.6rem",
                    fontWeight: 800,
                    bgcolor: alpha("#dc2626", 0.12),
                    color: "#b91c1c",
                  }}
                />
              ) : (
                rateModified && (
                  <Chip
                    size="small"
                    label="Rate Modified"
                    sx={{
                      height: 18,
                      fontSize: "0.6rem",
                      fontWeight: 700,
                      bgcolor: alpha("#f59e0b", 0.15),
                      color: "#b45309",
                    }}
                  />
                )
              )}
              {isFirstRate(it) && (
                <Chip
                  size="small"
                  label="New vendor rate"
                  data-testid="po-rate-new"
                  sx={{
                    height: 18,
                    fontSize: "0.6rem",
                    fontWeight: 800,
                    bgcolor: alpha("#2563eb", 0.1),
                    color: "#1d4ed8",
                  }}
                />
              )}
              {rcStatus && (
                <Chip
                  size="small"
                  label={`Rate ${rcStatus.label.toLowerCase()} · ${it.rateChangeRequestNumber}`}
                  data-testid="po-rate-change-status"
                  sx={{
                    height: 18,
                    fontSize: "0.6rem",
                    fontWeight: 800,
                    bgcolor: rcStatus.bg,
                    color: rcStatus.color,
                  }}
                />
              )}
            </Box>
          </Box>
          {nameLocked ? (
            <Typography variant="body2" color="primary.main" fontWeight={700}>
              {it.skuCode || "—"}
            </Typography>
          ) : (
            <TextField
              size="small"
              placeholder="SKU"
              value={it.skuCode}
              onChange={(e) =>
                setItem(idx, { skuCode: e.target.value.toUpperCase() })
              }
            />
          )}
          <TextField
            size="small"
            type="number"
            placeholder="0"
            value={it.quantity}
            onChange={(e) => setItem(idx, { quantity: e.target.value })}
            inputProps={{ min: 0, style: { textAlign: "right" } }}
            sx={NO_SPIN}
          />
          {/* A line filled from an indent, vendor product or saved PO may say "Kg" —
            shown and saved as KGS, the dropdown's spelling. */}
          {/* The row's own unit is always an option (an indent bound to a
            SKU's purchase unit says "BOX", not the list's "Box"), so the
            select never shows blank for a unit it was actually given. */}
          <TextField
            size="small"
            select
            value={toKgsUnit(it.unit)}
            onChange={(e) => setItem(idx, { unit: e.target.value })}
            inputProps={{ "data-testid": "po-line-unit" }}
          >
            {(UNITS.includes(toKgsUnit(it.unit)) || !it.unit
              ? UNITS
              : [toKgsUnit(it.unit), ...UNITS]
            ).map((u) => (
              <MenuItem key={u} value={u}>
                {u}
              </MenuItem>
            ))}
          </TextField>
          <TextField
            size="small"
            type="number"
            placeholder="0.00"
            value={it.rate}
            onChange={(e) =>
              setItem(idx, {
                rate: e.target.value,
                manual: true,
                rateEdited: true,
                rateTyped: true,
              })
            }
            inputProps={{
              min: 0,
              step: 0.01,
              style: { textAlign: "right" },
              "data-testid": "po-line-rate",
            }}
            sx={NO_SPIN}
          />
          <Autocomplete
            freeSolo
            disableClearable
            size="small"
            options={GST_PRESETS.map(String)}
            value={
              it.gstRate === "" || it.gstRate == null ? "" : String(it.gstRate)
            }
            onInputChange={(_e, v, reason) => {
              const cleaned = v.replace(/[^\d.]/g, "");
              // Only a genuine keystroke marks the row manual. MUI also fires
              // 'reset'/'clear' on mount and on programmatic value changes (e.g.
              // when the vendor-master auto-fill sets the GST); those must NOT
              // flag the row, or auto-fill would be permanently blocked.
              const patch = { gstRate: cleaned === "" ? "" : Number(cleaned) };
              if (reason === "input") {
                patch.manual = true;
                patch.rateEdited = true;
                patch.gstTyped = true;
              }
              setItem(idx, patch);
            }}
            renderInput={(params) => (
              <TextField
                {...params}
                size="small"
                placeholder="GST %"
                inputProps={{
                  ...params.inputProps,
                  inputMode: "decimal",
                  style: { textAlign: "right" },
                }}
                InputProps={{
                  ...params.InputProps,
                  endAdornment: (
                    <Typography
                      variant="caption"
                      sx={{ pr: 0.5, color: "text.secondary" }}
                    >
                      %
                    </Typography>
                  ),
                }}
              />
            )}
          />
          <Typography
            variant="body2"
            sx={{ textAlign: "right", fontVariantNumeric: "tabular-nums" }}
          >
            {taxable.toFixed(2)}
          </Typography>
          <Typography
            variant="body2"
            sx={{
              textAlign: "right",
              fontVariantNumeric: "tabular-nums",
              color: "text.secondary",
            }}
          >
            {tax.toFixed(2)}
          </Typography>
          <Typography
            variant="body2"
            sx={{
              textAlign: "right",
              fontWeight: 700,
              fontVariantNumeric: "tabular-nums",
            }}
          >
            {total.toFixed(2)}
          </Typography>
          <Tooltip title="Remove">
            <span>
              <IconButton
                size="small"
                color="error"
                onClick={() =>
                  it.fromApprovedItem ? removeApprovedRow(idx) : removeItem(idx)
                }
                disabled={
                  !it.fromApprovedItem && items.length === 1 && !it.itemName
                }
              >
                <Trash2 size={15} />
              </IconButton>
            </span>
          </Tooltip>
        </Box>
        {lkStatus === LOOKUP.LOADING && (
          <Typography
            variant="caption"
            data-testid="po-vendor-rate-loading"
            sx={{ pl: { md: 1 }, color: "text.secondary", fontWeight: 600 }}
          >
            Fetching {rowVendorName || "the vendor"}'s rate…
          </Typography>
        )}
        {lkStatus === LOOKUP.FOUND && (
          <Typography
            variant="caption"
            data-testid="po-vendor-rate"
            data-rate={lk.vendorRate}
            sx={{ pl: { md: 1 }, color: "#0f766e", fontWeight: 700 }}
          >
            Vendor rate {fmtRate(lk.vendorRate)} / {lk.unit || it.unit} —
            fetched from {rowVendorName || "the Vendor Master"}
          </Typography>
        )}
        {(lkStatus === LOOKUP.NONE || lkStatus === LOOKUP.NO_RATE) && (
          <Box sx={{ display: "flex", alignItems: "flex-start", gap: 0.5, pl: { md: 1 } }}>
            <AlertTriangle size={13} color="#b45309" style={{ marginTop: 2, flexShrink: 0 }} />
            <Typography
              variant="caption"
              data-testid="po-rate-missing"
              sx={{ color: "#b45309", fontWeight: 600 }}
            >
              No vendor rate configured for this item. Enter the rate — it
              becomes {rowVendorName || "the vendor"}'s first rate for it when
              the PO is approved.
            </Typography>
          </Box>
        )}
        {isLookupBlocked(it) && (
          <Box sx={{ display: "flex", alignItems: "flex-start", gap: 0.5, pl: { md: 1 } }}>
            <AlertTriangle size={13} color="#b91c1c" style={{ marginTop: 2, flexShrink: 0 }} />
            <Typography
              variant="caption"
              data-testid="po-rate-blocked"
              sx={{ color: "#b91c1c", fontWeight: 600 }}
            >
              {lk.message}
            </Typography>
          </Box>
        )}
        {lkStatus === LOOKUP.UNIT_MISMATCH && lk?.unitChange && !rc.needsReason && (
          <Typography
            variant="caption"
            data-testid="po-unit-change-note"
            sx={{ pl: { md: 1 }, color: "#b45309", fontWeight: 600 }}
          >
            {lk.message}
          </Typography>
        )}
        {lkStatus === LOOKUP.ERROR && (
          <Box sx={{ display: "flex", alignItems: "center", gap: 1, pl: { md: 1 } }}>
            <Typography
              variant="caption"
              data-testid="po-rate-error"
              sx={{ color: "#b91c1c", fontWeight: 600 }}
            >
              {lk.message}
            </Typography>
            <Button size="small" onClick={retryRates} sx={{ textTransform: "none", py: 0 }}>
              Retry
            </Button>
          </Box>
        )}
        {rateMissing && !lkStatus && (
          <Box
            sx={{
              display: "flex",
              alignItems: "center",
              gap: 0.5,
              pl: { md: 1 },
            }}
          >
            <AlertTriangle size={13} color="#b45309" />
            <Typography
              variant="caption"
              sx={{ color: "#b45309", fontWeight: 600 }}
            >
              Rate not found in Vendor Master for SKU:{" "}
              {it.skuCode || it.itemName || "—"} — enter rate manually
            </Typography>
          </Box>
        )}
        {rc.needsReason && (
          <Box
            sx={{
              display: "flex",
              flexDirection: { xs: "column", md: "row" },
              alignItems: { md: "center" },
              gap: 1,
              pl: { md: 1 },
            }}
          >
            <Typography
              variant="caption"
              data-testid="po-rate-change-hint"
              sx={{ color: "#b91c1c", fontWeight: 600, flex: "1 1 50%" }}
            >
              {rc.unitChange ? (
                unitChangeHint(it, rc)
              ) : (
                <>
                  Vendor rate {fmtRate(rc.fetched)} → {fmtRate(it.rate)} (
                  {fmtDiff(
                    Number(it.rate) - rc.fetched,
                    rc.fetched > 0
                      ? ((Number(it.rate) - rc.fetched) / rc.fetched) * 100
                      : null,
                  )}
                  ). Goes to Rate Change Approvals — the PO can be approved, and the
                  vendor's rate changes, only once it is approved.
                </>
              )}
            </Typography>
            <TextField
              size="small"
              required
              label={rc.unitChange ? "Reason for unit change" : "Reason for rate change"}
              value={it.rateChangeReason || ""}
              onChange={(e) =>
                setItem(idx, { rateChangeReason: e.target.value })
              }
              error={!String(it.rateChangeReason || "").trim()}
              inputProps={{ maxLength: 500, "data-testid": "po-rate-reason" }}
              sx={{ flex: "1 1 50%" }}
            />
          </Box>
        )}
        {(() => {
          // Purchase unit → stock unit for this line's SKU, when it has one.
          const sku = it.skuId ? lineSkuById.get(String(it.skuId)) : null;
          const rule = conversionRule(sku);
          if (!rule) return null;
          const c = skuConversion(sku);
          const reversed = reversedRuleWarning(sku);
          if (reversed) {
            return (
              <Typography
                variant="caption"
                data-testid="po-line-conversion"
                sx={{ pl: { md: 1 }, fontWeight: 600, color: "#b91c1c" }}
              >
                {reversed}
              </Typography>
            );
          }
          const ok =
            sameUnit(it.unit, c.purchaseUnit) || sameUnit(it.unit, c.stockUnit);
          const qty = Number(it.quantity) || 0;
          return (
            <Typography
              variant="caption"
              data-testid="po-line-conversion"
              sx={{
                pl: { md: 1 },
                fontWeight: 600,
                color: ok ? "text.secondary" : "#b91c1c",
              }}
            >
              {ok
                ? `${rule}${sameUnit(it.unit, c.purchaseUnit) && qty > 0 ? ` · ${qty} ${it.unit} will stock as ${Math.round(qty * c.factor * 100) / 100} ${c.stockUnit}` : ""}`
                : `${rule} — choose ${c.purchaseUnit} or ${c.stockUnit}; ${it.unit} cannot be converted`}
            </Typography>
          );
        })()}
      </Box>
    );
  };

  // One JSL item row on a Jindal card — the single-vendor JSL form's own fields and calculation
  // (final price = base rate − upfront − bonanza; value = qty × final price; GST @ 18% on the PO).
  const renderJslRow = (it, idx) => {
    const { finalPrice, value } = jslLineCalc(it);
    const rateMissing =
      it.jslInit && it.jslRateDone && !it.jslCatalogRate && !(Number(it.baseRate) > 0);
    const num = (key, testId, label) => (
      <TextField
        size="small"
        type="number"
        placeholder="0.00"
        value={it[key] ?? ""}
        onChange={(e) => setItem(idx, { [key]: e.target.value })}
        inputProps={{
          min: 0,
          step: 0.01,
          style: { textAlign: "right" },
          "data-testid": testId,
          "aria-label": label,
        }}
        sx={NO_SPIN}
      />
    );
    return (
      <Box
        key={idx}
        data-testid="po-jsl-line"
        data-sku={it.skuCode || ""}
        sx={{ display: "flex", flexDirection: "column", gap: 0.5, px: 0.5 }}
      >
        <Box sx={{ display: "flex", gap: 1, alignItems: "baseline", flexWrap: "wrap", pl: { md: 1 } }}>
          <Typography variant="caption" sx={{ color: "primary.main", fontWeight: 700 }}>
            {it.indentItemDisplayNumber}
          </Typography>
          <Typography variant="caption" color="text.secondary">
            — {it.itemName}
          </Typography>
        </Box>
        <Box
          sx={{
            display: "grid",
            gridTemplateColumns: { xs: "1fr", md: JSL_GRID },
            gap: 1,
            alignItems: "center",
            p: { xs: 1.5, md: 0.5 },
            px: { md: 1 },
            borderRadius: "10px",
            border: rateMissing ? "1px solid" : { xs: "1px solid", md: "none" },
            borderColor: rateMissing ? "warning.main" : "divider",
            bgcolor: rateMissing ? alpha("#f59e0b", 0.06) : "transparent",
          }}
        >
          <TextField
            size="small"
            placeholder="Grade"
            value={it.grade ?? ""}
            onChange={(e) => setItem(idx, { grade: e.target.value })}
            inputProps={{ "data-testid": "po-jsl-grade", "aria-label": "Grade" }}
          />
          <TextField
            size="small"
            placeholder="Width"
            value={it.width ?? ""}
            onChange={(e) => setItem(idx, { width: e.target.value })}
            inputProps={{ "data-testid": "po-jsl-width", "aria-label": "Width" }}
          />
          <TextField
            size="small"
            placeholder="Finish"
            value={it.finish ?? ""}
            onChange={(e) => setItem(idx, { finish: e.target.value })}
            inputProps={{ "data-testid": "po-jsl-finish", "aria-label": "Finish" }}
          />
          <Typography variant="body2" color="primary.main" fontWeight={700} sx={{ overflowWrap: "anywhere" }}>
            {it.skuCode || "—"}
          </Typography>
          <TextField
            size="small"
            type="number"
            placeholder="0"
            value={it.quantity}
            onChange={(e) => setItem(idx, { quantity: e.target.value })}
            inputProps={{ min: 0, style: { textAlign: "right" }, "data-testid": "po-jsl-qty", "aria-label": "Quantity" }}
            sx={NO_SPIN}
          />
          <TextField
            size="small"
            select
            value={it.jslUnit || "Kgs"}
            onChange={(e) => setItem(idx, { jslUnit: e.target.value })}
            inputProps={{ "data-testid": "po-jsl-unit", "aria-label": "Unit" }}
          >
            {(JSL_UNITS.includes(it.jslUnit) || !it.jslUnit ? JSL_UNITS : [it.jslUnit, ...JSL_UNITS]).map((u) => (
              <MenuItem key={u} value={u}>{u}</MenuItem>
            ))}
          </TextField>
          {num("baseRate", "po-jsl-base-rate", "Base rate")}
          {num("upfrontDiscount", "po-jsl-upfront", "Upfront discount")}
          {num("bonanzaDiscount", "po-jsl-bonanza", "Bonanza discount")}
          <Typography variant="body2" data-testid="po-jsl-final" sx={{ textAlign: "right", fontVariantNumeric: "tabular-nums" }}>
            {finalPrice.toFixed(2)}
          </Typography>
          <Typography variant="body2" data-testid="po-jsl-value" sx={{ textAlign: "right", fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>
            {value.toFixed(2)}
          </Typography>
          <Tooltip title="Remove">
            <span>
              <IconButton size="small" color="error" onClick={() => removeApprovedRow(idx)}>
                <Trash2 size={15} />
              </IconButton>
            </span>
          </Tooltip>
        </Box>
        {rateMissing && (
          <Box sx={{ display: "flex", alignItems: "center", gap: 0.5, pl: { md: 1 } }}>
            <AlertTriangle size={13} color="#b45309" />
            <Typography variant="caption" data-testid="po-jsl-rate-missing" sx={{ color: "#b45309", fontWeight: 600 }}>
              Rate not found in {JSL_VENDOR_NAME} vendor master — enter base rate manually
            </Typography>
          </Box>
        )}
      </Box>
    );
  };

  // Column titles of the OTHER item rows (by vendor: inside each vendor's card).
  const otherHeaderRow = <OtherHeaderRow />;
  const jslHeaderRow = <JslHeaderRow />;

  // By vendor: one card per vendor (= one PO) — the vendor, its delivery and
  // payment terms, its items and total — then the items that still need a vendor.
  // Saving several POs runs one request after another — stay busy until all are done.
  const busy = saving || previewing || Boolean(pendingMode);
  const manyPos = groupMode && poGroups.length > 1;
  // One colour per vendor PO: the dot under each row's vendor ties rows to their PO.
  const PO_DOT_COLORS = ["#16a34a", "#2563eb", "#d97706", "#9333ea", "#0891b2", "#e11d48"];
  // A row's vendor (by vendor): fixed by the approved quotation → read-only;
  // otherwise a dropdown — the item's previous vendors first, then every active
  // vendor. Changing it moves the item to that vendor's PO.
  const renderRowVendor = (it, g, gi) => {
    const approvedRow = approvedById.get(String(it.indentItemId)) || it;
    const locked = isLockedItem(it);
    const previous = locked ? [] : previousVendorOptions(approvedRow, vendorOptions);
    const previousIds = new Set(previous.map((o) => String(o._id)));
    const options = locked ? [] : previous.length
      ? [
        ...previous.map((o) => ({ ...o, _group: "Previous vendors of this item" })),
        ...allVendorRowOptions.filter((o) => !previousIds.has(String(o._id))),
      ]
      : allVendorRowOptions;
    const current = g.vendor ? { ...g.vendor, _id: g.key } : null;
    return (
      <Box sx={{ minWidth: 0 }}>
        {locked ? (
          <Box
            sx={{ border: "1px solid #e2e8f0", borderRadius: "8px", px: "13px", py: "7px", bgcolor: "#f8fafc" }}
            data-testid="po-row-vendor-fixed"
          >
            <Typography sx={{ fontWeight: 700, fontSize: "0.84rem", color: PFMS.ink }} noWrap>
              {g.vendor?.name || "—"}
            </Typography>
          </Box>
        ) : (
          <Autocomplete
            size="small"
            fullWidth
            disableClearable
            options={options}
            groupBy={(o) => o._group}
            loading={vendorsLoading}
            value={current}
            getOptionLabel={(o) => o?.name || ""}
            isOptionEqualToValue={(o, v) => String(o._id) === String(v._id)}
            onChange={(_e, o) => {
              if (o && String(o._id) !== String(g.key)) pickItemVendor(it, String(o._id));
            }}
            renderInput={(params) => (
              <TextField
                {...params}
                placeholder="Select vendor"
                inputProps={{ ...params.inputProps, "aria-label": `Vendor — ${it.itemName}`, "data-testid": "po-row-vendor" }}
              />
            )}
          />
        )}
        {/* One line: which PO the row is on, and how its vendor was chosen. */}
        <Box sx={{ display: "flex", alignItems: "center", gap: 0.6, mt: 0.25, minWidth: 0 }}>
          <Box
            component="span"
            sx={{ width: 7, height: 7, borderRadius: "50%", flexShrink: 0, bgcolor: PO_DOT_COLORS[gi % PO_DOT_COLORS.length] }}
          />
          <Typography sx={{ fontSize: "0.68rem", color: "text.secondary", fontWeight: 600, minWidth: 0 }} noWrap>
            PO {gi + 1} of {poGroups.length} · {g.rows.length} item{g.rows.length === 1 ? "" : "s"}
            {locked ? (
              <Tooltip title={VENDOR_SOURCE_LABEL[approvedRow?.vendorSource] || "Vendor fixed"}>
                <Box component="span" sx={{ color: "#0f766e" }} data-testid="po-vendor-locked"> · Fixed by quotation</Box>
              </Tooltip>
            ) : isPreselectedItem(it) ? (
              <Tooltip title={VENDOR_SOURCE_LABEL.PO_PREPARATION}>
                <Box component="span" sx={{ color: "#0f766e" }} data-testid="po-vendor-preselected"> · Picked at 1.02</Box>
              </Tooltip>
            ) : null}
          </Typography>
        </Box>
      </Box>
    );
  };
  const groupTotalOf = (g) =>
    g.rows.reduce(
      (sum, { it }) => sum + (groupFormat(g) === "JSL" ? jslCardLine(it) : lineCalc(it)).total,
      0,
    );
  // Preview one vendor's PO; the checklist remembers it was opened.
  const previewGroup = (g) => {
    setPreviewedPos((cur) => ({ ...cur, [g.key]: true }));
    handlePreview(g);
  };
  const reviewedCount = poGroups.filter((g) => reviewedPos[g.key]).length;
  const allReviewed = poGroups.length > 0 && reviewedCount === poGroups.length;
  // The "Items & Vendors" sheet: one row per item, every column in line. A
  // vendor's PO fields (delivery, lead time, credit, payment terms) are shown on
  // each of its rows and edit that one PO; Delivery Terms, Remarks and the PO
  // total / PDF span the PO's rows.
  // Top-aligned: every input of a row sits on one line; captions hang below it.
  const sheetCellSx = {
    borderBottom: "1px solid #e2e8f0",
    px: 1,
    py: "8px",
    verticalAlign: "top",
    bgcolor: "#fff",
  };
  const sheetHeadSx = {
    position: "sticky",
    top: 0,
    zIndex: 2,
    bgcolor: "#f8fafc",
    borderBottom: "1px solid #e2e8f0",
    px: 1,
    py: 0.75,
    textAlign: "left",
    fontSize: "0.66rem",
    fontWeight: 800,
    color: PFMS.ink,
    textTransform: "uppercase",
    letterSpacing: "0.02em",
    whiteSpace: "nowrap",
  };
  // Every column is a per-row cell of the same height (no helper lines under the
  // inputs — a problem shows as a red border with the reason on hover). Only the
  // PO's total + PDF spans the PO's rows. `inset`: the title starts where the
  // input's text starts (MUI's 14px inner padding).
  const SHEET_ROW_COLS = [
    { key: "vendor", label: "Vendor", width: 220, inset: true },
    { key: "edd", label: "Expected Delivery *", width: 168, inset: true },
    { key: "lead", label: "Lead Time (Days)", width: 112, inset: true },
    { key: "credit", label: "Credit (Days)", width: 104, inset: true },
    { key: "pay", label: "Payment Terms", width: 170, inset: true },
    { key: "dterms", label: "Delivery Terms", width: 180, inset: true },
    { key: "remarks", label: "Remarks", width: 180, inset: true },
  ];
  const SHEET_PO_COLS = [{ key: "total", label: "PO Total · PDF", width: 150, center: true }];
  const renderVendorGroups = () => (
    <Box sx={{ display: "flex", flexDirection: "column", gap: 2 }}>
      {["OTHER", "JSL"].map((fmt) => {
        // One sheet per format: the Other vendors' cards, then the Jindal (JSL) cards — each with its own columns.
        const groups = poGroups.filter((g) => groupFormat(g) === fmt);
        if (!groups.length) return null;
        return (
        <Box
          key={fmt}
          data-testid="po-vendor-sheet"
          data-format={fmt}
          sx={{ overflow: "auto", maxHeight: { md: "62vh" }, border: "1px solid #e2e8f0", borderRadius: "10px" }}
        >
          <Box component="table" sx={{ width: "100%", minWidth: fmt === "JSL" ? 2540 : 2390, borderCollapse: "separate", borderSpacing: 0 }}>
            <Box component="thead">
              <Box component="tr">
                <Box component="th" sx={{ ...sheetHeadSx, width: 44, textAlign: "center" }}>#</Box>
                <Box component="th" sx={{ ...sheetHeadSx, minWidth: fmt === "JSL" ? 1110 : 960, p: 0, pt: 0.75 }}>
                  {fmt === "JSL" ? jslHeaderRow : otherHeaderRow}
                </Box>
                {[...SHEET_ROW_COLS, ...SHEET_PO_COLS].map((c) => (
                  <Box
                    component="th"
                    key={c.key}
                    sx={{
                      ...sheetHeadSx,
                      width: c.width,
                      minWidth: c.width,
                      ...(c.inset ? { pl: "22px" } : {}),
                      ...(c.center ? { textAlign: "center" } : {}),
                    }}
                  >
                    {c.label}
                  </Box>
                ))}
              </Box>
            </Box>
            <Box component="tbody">
              {(() => {
                // Numbering carries on from the sheet above (Other rows first, then the Jindal ones).
                let serial = fmt === "JSL"
                  ? poGroups.filter((x) => groupFormat(x) !== "JSL").reduce((n, x) => n + x.rows.length, 0)
                  : 0;
                return groups.map((g, li) => {
                  const gi = poGroups.indexOf(g);
                  const t = termsOfGroup(g);
                  const de = deliveryErrors(t);
                  const v = g.vendor || {};
                  const span = g.rows.length;
                  const defaultLead = vendorLeadDays(v);
                  const leadNote =
                    t.leadSource === "VENDOR"
                      ? "From the vendor master"
                      : defaultLead != null && parseLeadDays(t.leadTime) !== defaultLead
                        ? `Vendor default: ${defaultLead} day${defaultLead === 1 ? "" : "s"}`
                        : "";
                  // A clear line between vendors (= between POs).
                  const groupTop = li > 0 ? { borderTop: `2px solid ${alpha("#2563eb", 0.3)}` } : {};
                  return g.rows.map(({ it, idx }, ri) => {
                    serial += 1;
                    const cell = { ...sheetCellSx, ...(ri === 0 ? groupTop : {}) };
                    const label = (what) => `${what} — ${v.name || "vendor"}`;
                    return (
                      <Box component="tr" key={`${g.key}-${idx}`} data-testid={ri === 0 ? "po-vendor-group" : undefined}>
                        <Box component="td" sx={{ ...cell, pt: "18px", textAlign: "center", fontWeight: 700, color: "text.secondary", fontSize: "0.82rem" }}>
                          {serial}
                        </Box>
                        {/* the item row adds its own 4px inside */}
                        <Box component="td" sx={{ ...cell, px: 0, py: "4px" }}>
                          {fmt === "JSL" ? renderJslRow(it, idx) : renderOtherRow(it, idx)}
                        </Box>
                        <Box component="td" sx={cell}>{renderRowVendor(it, g, gi)}</Box>
                        <Box component="td" sx={cell}>
                          <Tooltip title={de.edd || ""} placement="top">
                            <Box>
                              <DateInputDDMMYYYY
                                fullWidth
                                required
                                value={t.expectedDeliveryDate}
                                onChange={(val) => setGroupTerms(g, (h) => setDeliveryDate(h, val))}
                                error={Boolean(de.edd)}
                                inputProps={{ "data-testid": "po-expected-delivery", "aria-label": label("Expected delivery date") }}
                              />
                            </Box>
                          </Tooltip>
                        </Box>
                        <Box component="td" sx={cell}>
                          <Tooltip title={de.lead || leadNote || ""} placement="top">
                            <TextField
                              fullWidth
                              size="small"
                              value={t.leadTime}
                              placeholder="e.g. 7"
                              inputProps={{ inputMode: "numeric", "data-testid": "po-lead-time", "aria-label": label("Lead time in days") }}
                              onChange={(e) => {
                                const raw = e.target.value.trim();
                                if (/^\d{0,3}$/.test(raw)) setGroupTerms(g, (h) => setLeadTime(h, raw));
                              }}
                              error={Boolean(de.lead)}
                            />
                          </Tooltip>
                        </Box>
                        <Box component="td" sx={cell}>
                          <TextField
                            type="number"
                            fullWidth
                            size="small"
                            value={t.creditPeriod}
                            onChange={(e) => setGroupTerms(g, (h) => ({ ...h, creditPeriod: e.target.value }))}
                            inputProps={{ min: 0, "aria-label": label("Credit period in days") }}
                          />
                        </Box>
                        <Box component="td" sx={cell}>
                          <TextField
                            fullWidth
                            size="small"
                            value={t.paymentTerms}
                            placeholder="e.g. 30 days"
                            onChange={(e) => setGroupTerms(g, (h) => ({ ...h, paymentTerms: e.target.value }))}
                            inputProps={{ "aria-label": label("Payment terms") }}
                          />
                        </Box>
                        <Box component="td" sx={cell}>
                          <TextField
                            fullWidth
                            size="small"
                            value={t.deliveryTerms || ""}
                            placeholder="e.g. Door delivery"
                            onChange={(e) => setGroupTerms(g, (h) => ({ ...h, deliveryTerms: e.target.value }))}
                            inputProps={{ maxLength: 300, "data-testid": "po-group-delivery-terms", "aria-label": label("Delivery terms") }}
                          />
                        </Box>
                        <Box component="td" sx={cell}>
                          <Tooltip title="Internal note — not printed on the PO PDF" placement="top">
                            <TextField
                              fullWidth
                              size="small"
                              value={t.remarks || ""}
                              placeholder="Internal note"
                              onChange={(e) => setGroupTerms(g, (h) => ({ ...h, remarks: e.target.value }))}
                              inputProps={{ maxLength: 1000, "data-testid": "po-group-remarks", "aria-label": label("Remarks, internal") }}
                            />
                          </Tooltip>
                        </Box>
                        {ri === 0 && (
                          <Box
                            component="td"
                            rowSpan={span}
                            sx={{ ...cell, verticalAlign: "middle", borderLeft: "1px solid #e2e8f0", textAlign: "center", bgcolor: alpha("#2563eb", 0.03) }}
                          >
                            <Typography sx={{ fontWeight: 800, color: "primary.dark", fontSize: "0.95rem", lineHeight: 1.2 }}>
                              {fmtINR(groupTotalOf(g))}
                            </Typography>
                            <Typography sx={{ fontSize: "0.66rem", color: "text.secondary", fontWeight: 600, mb: 0.5 }}>
                              PO {gi + 1} · {span} item{span === 1 ? "" : "s"}
                            </Typography>
                            <Box sx={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 0.25 }}>
                              <Button
                                size="small"
                                variant="outlined"
                                startIcon={<Eye size={14} />}
                                onClick={() => previewGroup(g)}
                                disabled={busy}
                                sx={{ whiteSpace: "nowrap", py: 0.25 }}
                              >
                                Preview PDF
                              </Button>
                              <Button
                                size="small"
                                startIcon={<FileText size={13} />}
                                onClick={() => setTermsFor(g.key)}
                                data-testid="po-group-edit-terms"
                                sx={{ minWidth: 0, px: 0.5, py: 0, fontSize: "0.7rem", whiteSpace: "nowrap" }}
                              >
                                {t.terms?.edited ? "T&C edited" : "Edit T&C"}
                              </Button>
                            </Box>
                          </Box>
                        )}
                      </Box>
                    );
                  });
                });
              })()}
            </Box>
          </Box>
        </Box>
        );
      })}
      {unassignedGroup && (
        <Box
          data-testid="po-no-vendor-group"
          sx={{
            border: `1px dashed ${alpha("#f59e0b", 0.8)}`,
            borderRadius: "10px",
            overflow: "hidden",
          }}
        >
          <Box
            sx={{
              px: 2,
              py: 1.25,
              display: "flex",
              alignItems: "center",
              gap: 1,
              flexWrap: "wrap",
              bgcolor: alpha("#f59e0b", 0.07),
            }}
          >
            <AlertTriangle size={17} color="#b45309" />
            <Typography
              sx={{
                fontWeight: 800,
                fontSize: "0.92rem",
                color: "#92400e",
                flex: 1,
              }}
            >
              No vendor yet ({unassignedGroup.rows.length})
            </Typography>
            <Typography variant="caption" color="text.secondary">
              Pick a vendor — the item joins that vendor&apos;s PO
            </Typography>
          </Box>
          {unassignedGroup.rows.map(({ it, idx }) => {
            const approvedRow = approvedById.get(String(it.indentItemId)) || it;
            return (
              <Box
                key={it.indentItemId}
                data-testid="po-no-vendor-line"
                data-sku={it.skuCode || ""}
                sx={{
                  display: "grid",
                  gridTemplateColumns: {
                    xs: "1fr",
                    md: "minmax(0, 1fr) minmax(300px, 400px) 36px",
                  },
                  gap: 1.5,
                  alignItems: "start",
                  px: 2,
                  py: 1.25,
                  borderTop: `1px solid ${alpha("#f59e0b", 0.25)}`,
                }}
              >
                <Box sx={{ minWidth: 0 }}>
                  <Typography variant="body2" fontWeight={700}>
                    {it.itemName}
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    {[
                      it.indentItemDisplayNumber,
                      it.skuCode && `SKU ${it.skuCode}`,
                      `Qty ${it.quantity} ${it.unit || ""}`.trim(),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </Typography>
                </Box>
                {/* Two ways to choose the vendor — nothing is picked for the user: Select Previous Vendor
                    (placed-PO history of this item) or Add New Vendor (any active Vendor Master vendor). */}
                <ItemVendorPicker
                  row={approvedRow}
                  vendors={vendorOptions}
                  loading={vendorsLoading}
                  value={null}
                  onChange={(o) => {
                    if (o) pickItemVendor(it, String(o._id));
                  }}
                  onCreateVendor={() => setAddVendorFor(approvedRow)}
                  testId="po-vendor-pick"
                />
                <Tooltip title="Remove from this PO">
                  <IconButton
                    size="small"
                    color="error"
                    onClick={() => removeApprovedRow(idx)}
                  >
                    <Trash2 size={15} />
                  </IconButton>
                </Tooltip>
              </Box>
            );
          })}
        </Box>
      )}
      {/* Review checklist — preview each PO, tick it; Send for PO Release needs every PO ticked. */}
      {poGroups.length > 0 && (isCreate || isRevise) && (
        <Box
          data-testid="po-review-checklist"
          sx={{ border: `1px solid ${alpha("#16a34a", 0.35)}`, borderRadius: "10px", overflow: "hidden" }}
        >
          <Box sx={{ px: 2, py: 1, bgcolor: alpha("#16a34a", 0.06), display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap" }}>
            <ClipboardCheck size={17} color="#15803d" />
            <Typography sx={{ fontWeight: 800, fontSize: "0.9rem", color: "#14532d", flex: 1, minWidth: 220 }}>
              Review checklist — preview each PO, then tick it as reviewed
            </Typography>
            <Chip
              size="small"
              data-testid="po-review-count"
              label={`${reviewedCount} of ${poGroups.length} reviewed`}
              sx={{
                fontWeight: 700,
                ...(allReviewed
                  ? { bgcolor: "#15803d", color: "#ffffff", "& .MuiChip-label": { color: "#ffffff" } }
                  : { bgcolor: alpha("#0f172a", 0.08), color: "#334155", "& .MuiChip-label": { color: "#334155" } }),
              }}
            />
          </Box>
          {poGroups.map((g, gi) => (
            <Box
              key={g.key}
              data-testid="po-review-check-row"
              sx={{ display: "flex", alignItems: "center", gap: 1.5, px: 2, py: 0.75, borderTop: "1px solid #e2e8f0", flexWrap: "wrap" }}
            >
              <FormControlLabel
                sx={{ flex: "1 1 320px", m: 0, alignItems: "center" }}
                control={(
                  <Checkbox
                    size="small"
                    checked={Boolean(reviewedPos[g.key])}
                    onChange={(e) => setReviewedPos((cur) => ({ ...cur, [g.key]: e.target.checked }))}
                    inputProps={{ "data-testid": "po-review-check" }}
                  />
                )}
                label={(
                  <Box sx={{ minWidth: 0 }}>
                    <Typography sx={{ fontWeight: 700, fontSize: "0.84rem", color: PFMS.ink }}>
                      PO {gi + 1} · {g.vendor?.name || "—"}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      {g.rows.length} item{g.rows.length === 1 ? "" : "s"} · {fmtINR(groupTotalOf(g))}
                      {" · "}
                      {previewedPos[g.key] ? "PDF previewed" : "PDF not previewed yet"}
                    </Typography>
                  </Box>
                )}
              />
              <Button
                size="small"
                variant={previewedPos[g.key] ? "text" : "outlined"}
                startIcon={<Eye size={14} />}
                onClick={() => previewGroup(g)}
                disabled={busy}
                sx={{ whiteSpace: "nowrap" }}
              >
                Preview PDF
              </Button>
            </Box>
          ))}
        </Box>
      )}
    </Box>
  );

  return (
    <Dialog
      open={open}
      onClose={() => onClose?.(false)}
      maxWidth={groupMode ? "xl" : "lg"}
      fullWidth
      PaperProps={{
        sx: {
          height: { xs: "100%", md: "92vh" },
          display: "flex",
          flexDirection: "column",
          borderRadius: { xs: 0, md: "8px" },
          overflow: "hidden",
        },
      }}
    >
      {/* Header */}
      <Box
        sx={{
          px: 3,
          py: 2,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          background:
            "linear-gradient(135deg, #1e3a8a 0%, #1d4ed8 55%, #3b82f6 100%)",
          color: "#fff",
        }}
      >
        <Box sx={{ display: "flex", alignItems: "center", gap: 1.5 }}>
          <ShoppingBag size={22} />
          <Box>
            <Typography
              sx={{ fontWeight: 800, fontSize: "1.05rem", color: "#fff" }}
            >
              {isEdit
                ? `Edit ${poDisplayNumber(po)}`
                : isRevise
                  ? `Revise ${poDisplayNumber(reviseFrom)}`
                  : "New Purchase Order"}
            </Typography>
            <Typography
              sx={{ fontSize: "0.72rem", color: "rgba(255,255,255,0.8)" }}
            >
              {isRevise
                ? "Create a new PO from the cancelled one — edit, then Save as Draft"
                : "Step 1.4 · Create PO & Release to Supplier"}
            </Typography>
          </Box>
        </Box>
        <IconButton onClick={() => onClose?.(false)} sx={{ color: "#fff" }}>
          <X size={20} />
        </IconButton>
      </Box>

      {/* Body */}
      <Box
        sx={{
          flexGrow: 1,
          overflowY: "auto",
          p: groupMode ? 2 : 3,
          display: "flex",
          flexDirection: "column",
          gap: groupMode ? 1.5 : 2.5,
          bgcolor: PFMS.canvas,
        }}
      >
        {/* Source + vendor */}
        <Paper elevation={0} sx={groupMode ? SECTION_COMPACT : SECTION}>
          <Typography
            sx={{
              // By vendor the two fields speak for themselves — no card title.
              display: groupMode ? "none" : "flex",
              alignItems: "center",
              gap: 1,
              mb: 2,
              fontWeight: 700,
              color: "primary.main",
            }}
          >
            <FileText size={18} />{" "}
            {groupMode
              ? "Purchase Order Details"
              : approvedItemMode
                ? "Approved Item(s) & Vendor"
                : isRevise
                  ? "Revised Items & Vendor"
                  : "Source Indent & Vendor"}
          </Typography>
          <Grid container spacing={groupMode ? 1.5 : 2}>
            <Grid item xs={12} sm={groupMode ? 3 : 4}>
              <TextField
                select
                fullWidth
                required
                label="PO Format Type"
                value={poFormatType}
                onChange={(e) => handleFormatChange(e.target.value)}
                disabled={isEdit || isRevise}
                helperText={
                  groupMode
                    ? poGroups.some((g) => groupFormat(g) === "JSL")
                      ? "Each vendor's PO has its own format — Jindal POs use JSL, the others Other"
                      : approvedItemMode && !formatManual && selectedApprovedItems.length
                        ? "Set from the vendor"
                        : undefined
                      : isJsl
                        ? `JSL — grade/width/finish + discount pricing${approvedItemMode && !formatManual ? " · set from the vendor" : ""}`
                        : "Other — standard item / rate"
                }
              >
                <MenuItem value="OTHER">Other</MenuItem>
                <MenuItem value="JSL">JSL</MenuItem>
              </TextField>
            </Grid>
            {/* By vendor every item is listed under its vendor — no single vendor to pick. */}
            {!groupMode && (
              <Grid item xs={12} sm={8}>
                {approvedItemMode && assignedVendors.length > 0 ? (
                  <TextField
                    select
                    fullWidth
                    label="Assigned Vendor"
                    value={assignedVendorId}
                    onChange={(e) => chooseAssignedVendor(e.target.value)}
                    inputProps={{ "data-testid": "assigned-vendor" }}
                    helperText="Vendors already fixed for approved items — picking one adds its items"
                  >
                    <MenuItem value="">
                      <em>All approved items — choose manually</em>
                    </MenuItem>
                    {assignedVendors.map((g) => (
                      <MenuItem key={g.vendorId} value={g.vendorId}>
                        {g.vendorName} — {g.items.length} item
                        {g.items.length === 1 ? "" : "s"}
                      </MenuItem>
                    ))}
                  </TextField>
                ) : null}
              </Grid>
            )}
            <Grid item xs={12} sm={groupMode ? 9 : 6}>
              {isEdit ? (
                <TextField
                  label="Indent Number"
                  fullWidth
                  value={indent?.indentNumber || ""}
                  disabled
                />
              ) : isRevise ? (
                <TextField
                  label="Revised From"
                  fullWidth
                  value={poDisplayNumber(reviseFrom)}
                  disabled
                  helperText="A new PO will be created — the cancelled PO is left unchanged"
                />
              ) : approvedItemMode ? (
                <Autocomplete
                  multiple
                  disableCloseOnSelect
                  options={pickerOptions}
                  loading={approvedItemsLoading}
                  value={selectedApprovedItems}
                  getOptionLabel={(o) =>
                    o
                      ? `${o.indentItemDisplayNumber || o.itemDisplayNumber || o.indentNumber} — ${o.itemName}`
                      : ""
                  }
                  isOptionEqualToValue={(o, v) =>
                    String(o.indentItemId) === String(v.indentItemId)
                  }
                  getOptionDisabled={(o) => !!itemVendorBlock(o)}
                  onChange={(_e, vals) => applyApprovedItems(vals)}
                  // The picked items are listed below, each with its vendor.
                  renderTags={(vals) => (
                    <Typography
                      sx={{
                        pl: 0.75,
                        fontSize: "0.86rem",
                        fontWeight: 700,
                        color: "primary.main",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {vals.length} item{vals.length === 1 ? "" : "s"} selected
                    </Typography>
                  )}
                  filterOptions={(opts, { inputValue }) => {
                    const q = inputValue.trim().toLowerCase();
                    if (!q) return opts;
                    return opts.filter((o) =>
                      [
                        o.indentItemDisplayNumber,
                        o.itemDisplayNumber,
                        o.itemName,
                        o.skuCode,
                        o.indentNumber,
                        o.vendorName,
                      ].some((f) =>
                        String(f || "")
                          .toLowerCase()
                          .includes(q),
                      ),
                    );
                  }}
                  renderOption={(props, o) => (
                    <Box
                      component="li"
                      {...props}
                      key={o.indentItemId}
                      sx={{ display: "block !important", py: 1 }}
                    >
                      <Box
                        sx={{ display: "flex", alignItems: "center", gap: 1 }}
                      >
                        <Typography
                          variant="body2"
                          fontWeight={700}
                          color="primary.main"
                        >
                          {o.indentItemDisplayNumber || o.itemDisplayNumber}
                        </Typography>
                        {o.quoteNotRequired ? (
                          <Chip
                            label="Quote Not Required"
                            size="small"
                            sx={{
                              height: 18,
                              fontSize: "0.6rem",
                              fontWeight: 700,
                              bgcolor: "#eef2f6",
                              color: "#475569",
                            }}
                          />
                        ) : null}
                      </Box>
                      <Typography variant="caption" color="text.secondary">
                        {[
                          o.itemName,
                          o.skuCode && `SKU: ${o.skuCode}`,
                          `Approved: ${o.approvedQuantity}`,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </Typography>
                      {itemVendorBlock(o) ? (
                        <Typography
                          variant="caption"
                          sx={{
                            display: "block",
                            color: "error.main",
                            fontWeight: 600,
                          }}
                        >
                          {itemVendorBlock(o)}
                        </Typography>
                      ) : o.vendorState === "SET" ? (
                        <Typography
                          variant="caption"
                          sx={{
                            display: "block",
                            color: "#0f766e",
                            fontWeight: 600,
                          }}
                        >
                          Vendor: {o.vendorName} ·{" "}
                          {VENDOR_SOURCE_LABEL[o.vendorSource]}
                        </Typography>
                      ) : null}
                    </Box>
                  )}
                  renderInput={(params) => (
                    <TextField
                      {...params}
                      label="Approved Item(s) *"
                      placeholder="Select one or more approved items"
                      helperText={
                        groupMode
                          ? undefined
                          : assignedVendorId
                            ? `Showing the items assigned to ${assignedVendors.find((g) => g.vendorId === assignedVendorId)?.vendorName || "this vendor"}`
                            : "Item-wise PO — only approved, not-yet-PO'd items are listed"
                      }
                      InputProps={{
                        ...params.InputProps,
                        endAdornment: (
                          <>
                            {approvedItemsLoading ? (
                              <CircularProgress size={14} />
                            ) : null}
                            {params.InputProps.endAdornment}
                          </>
                        ),
                      }}
                    />
                  )}
                />
              ) : (
                <TextField
                  label="Indent Number"
                  fullWidth
                  value={indent?.indentNumber || ""}
                  disabled
                  helperText="Multi-vendor approved indent (Step 1.3)"
                />
              )}
            </Grid>
            {!groupMode && (
              <Grid item xs={12} sm={6}>
                {!isEdit && approvedVendors.length > 0 ? (
                  <TextField
                    select
                    fullWidth
                    label="Approved Vendor *"
                    value={approvedVendorId}
                    onChange={(e) =>
                      applyApprovedVendor(
                        approvedVendors.find(
                          (v) =>
                            (v.vendorId?._id || v.vendorId) === e.target.value,
                        ),
                      )
                    }
                    helperText="From Step 1.3 — one PO is created per approved vendor"
                  >
                    {approvedVendors.map((v) => {
                      const vid = v.vendorId?._id || v.vendorId;
                      return (
                        <MenuItem key={vid} value={vid} disabled={!!v.poId}>
                          {v.vendorName}
                          {v.poId ? ` · PO ${v.poNumber || "created"}` : ""}
                        </MenuItem>
                      );
                    })}
                  </TextField>
                ) : (
                  <Autocomplete
                    options={vendorOptions}
                    loading={vendorsLoading}
                    value={vendor}
                    disabled={!!fixedVendor && !fixedVendor.conflict}
                    getOptionLabel={(o) => o?.name || ""}
                    isOptionEqualToValue={(o, v) => o._id === v._id}
                    onChange={(_e, v) => applyVendor(v)}
                    noOptionsText="No matching vendor"
                    filterOptions={(opts, { inputValue }) => {
                      const q = inputValue.trim().toLowerCase();
                      if (!q) return opts;
                      return opts.filter((o) =>
                        [
                          o.name,
                          o.contactPerson,
                          o.phone,
                          o.email,
                          o.gstNo,
                          o.panNo,
                        ].some((f) =>
                          String(f || "")
                            .toLowerCase()
                            .includes(q),
                        ),
                      );
                    }}
                    renderOption={(props, o) => (
                      <Box
                        component="li"
                        {...props}
                        key={o._id}
                        sx={{ display: "block !important", py: 1 }}
                      >
                        <Box
                          sx={{
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "space-between",
                            gap: 1,
                          }}
                        >
                          <Typography variant="body2" fontWeight={700}>
                            {o.name}
                          </Typography>
                          {o.products?.length > 0 && (
                            <Typography
                              variant="caption"
                              sx={{
                                color: "#0f766e",
                                fontWeight: 700,
                                whiteSpace: "nowrap",
                              }}
                            >
                              {o.products.length} product(s)
                            </Typography>
                          )}
                        </Box>
                        <Typography
                          variant="caption"
                          color="text.secondary"
                          sx={{ display: "block" }}
                        >
                          {[o.contactPerson, o.phone, o.email]
                            .filter(Boolean)
                            .join(" · ") || "—"}
                        </Typography>
                        <Typography
                          variant="caption"
                          color="text.secondary"
                          sx={{ display: "block" }}
                        >
                          {[
                            o.gstNo && `GST: ${o.gstNo}`,
                            o.panNo && `PAN: ${o.panNo}`,
                            o.creditPeriodDays != null &&
                              `Credit: ${o.creditPeriodDays}d`,
                          ]
                            .filter(Boolean)
                            .join(" · ") || "—"}
                        </Typography>
                        {(o.location || o.address) && (
                          <Typography
                            variant="caption"
                            color="text.secondary"
                            sx={{ display: "block" }}
                          >
                            {o.location || o.address}
                          </Typography>
                        )}
                      </Box>
                    )}
                    renderInput={(params) => (
                      <TextField
                        {...params}
                        label="Vendor *"
                        placeholder="Select from Vendor Master"
                        error={!!vendorConflict}
                        helperText={
                          vendorConflict ||
                          (fixedVendor
                            ? `${VENDOR_SOURCE_LABEL[fixedVendor.vendorSource]} — the PO must use this vendor`
                            : null) ||
                          " "
                        }
                        InputProps={{
                          ...params.InputProps,
                          endAdornment: (
                            <>
                              {vendorsLoading ? (
                                <CircularProgress size={14} />
                              ) : null}
                              {params.InputProps.endAdornment}
                            </>
                          ),
                        }}
                      />
                    )}
                  />
                )}
              </Grid>
            )}
          </Grid>

          {/* Vendor snapshot preview (by vendor, each vendor's card shows it) */}
          {vendor && !groupMode ? (
            <Box
              sx={{
                mt: 2,
                p: 1.5,
                borderRadius: "10px",
                bgcolor: alpha("#2563eb", 0.04),
                display: "flex",
                flexWrap: "wrap",
                gap: 2.5,
                alignItems: "center",
              }}
            >
              <Building2 size={16} color="#1d4ed8" />
              <Typography variant="caption" fontWeight={700}>
                {vendor.name}
              </Typography>
              <Typography variant="caption" color="text.secondary">
                GST: {vendor.gstNo || "—"}
              </Typography>
              <Typography variant="caption" color="text.secondary">
                PAN: {vendor.panNo || "—"}
              </Typography>
              <Typography variant="caption" color="text.secondary">
                {vendor.location || vendor.address || "—"}
              </Typography>
              <Typography variant="caption" color="text.secondary">
                📞 {vendor.phone || "—"}
              </Typography>
              <Typography variant="caption" color="text.secondary">
                ✉ {vendor.email || "—"}
              </Typography>
              {vendorProducts.length > 0 && (
                <Typography
                  variant="caption"
                  sx={{ color: "#0f766e", fontWeight: 700 }}
                >
                  {vendorProducts.length} catalog product(s)
                </Typography>
              )}
            </Box>
          ) : null}
        </Paper>

        {/* Header / terms — by vendor it follows the items and holds only what all
            the POs share; each vendor's dates and payment terms sit in its card. */}
        <Paper elevation={0} sx={{ ...(groupMode ? SECTION_COMPACT : SECTION), order: groupMode ? 2 : 0 }}>
          <Box
            sx={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 1,
              mb: 2,
              flexWrap: "wrap",
            }}
          >
            <Typography
              sx={{
                display: "flex",
                alignItems: "center",
                gap: 1,
                fontWeight: 700,
                color: "#0f766e",
              }}
            >
              <ShoppingBag size={18} />{" "}
              {groupMode
                ? `PO Date${poGroups.length > 1 ? " — for all POs" : ""}`
                : "PO Terms"}
            </Typography>
            {groupMode ? (
              <Typography variant="caption" color="text.secondary">
                Delivery terms, remarks and T&amp;C are set on each vendor&apos;s PO above
              </Typography>
            ) : (
              <Button
                size="small"
                variant="outlined"
                startIcon={<FileText size={15} />}
                onClick={() => setTermsOpen(true)}
                data-testid="po-edit-terms"
              >
                Edit Terms &amp; Conditions
              </Button>
            )}
          </Box>
          <Grid container spacing={2}>
            {/* Lead Time and Expected Delivery Date fill each other (poLeadTime.js). */}
            <Grid item xs={groupMode ? 12 : 6} sm={groupMode ? 3 : 2.4}>
              <DateInputDDMMYYYY
                label="PO Date"
                fullWidth
                value={header.poDate}
                onChange={changePoDate}
              />
            </Grid>
            {!groupMode && (
              <>
                <Grid item xs={6} sm={2.4}>
                  <DateInputDDMMYYYY
                    label="Expected Delivery Date *"
                    fullWidth
                    required
                    value={header.expectedDeliveryDate}
                    onChange={(val) =>
                      setHeader((h) => setDeliveryDate(h, val))
                    }
                    error={Boolean(deliveryError.edd)}
                    helperText={deliveryError.edd}
                    inputProps={{ "data-testid": "po-expected-delivery" }}
                  />
                </Grid>
                <Grid item xs={6} sm={2.4}>
                  <TextField
                    label="Lead Time (Days)"
                    fullWidth
                    value={header.leadTime}
                    placeholder="e.g. 7"
                    inputProps={{
                      inputMode: "numeric",
                      "data-testid": "po-lead-time",
                    }}
                    onChange={(e) => {
                      const raw = e.target.value.trim();
                      if (/^\d{0,3}$/.test(raw))
                        setHeader((h) => setLeadTime(h, raw));
                    }}
                    error={Boolean(deliveryError.lead)}
                    helperText={deliveryError.lead || leadHint}
                    FormHelperTextProps={{ "data-testid": "po-lead-time-hint" }}
                  />
                </Grid>
                <Grid item xs={6} sm={2.4}>
                  <TextField
                    label="Credit Period (Days)"
                    type="number"
                    fullWidth
                    value={header.creditPeriod}
                    onChange={(e) =>
                      setHeader((h) => ({ ...h, creditPeriod: e.target.value }))
                    }
                    inputProps={{ min: 0 }}
                  />
                </Grid>
                <Grid item xs={6} sm={2.4}>
                  <TextField
                    label="Payment Terms"
                    fullWidth
                    value={header.paymentTerms}
                    onChange={(e) =>
                      setHeader((h) => ({ ...h, paymentTerms: e.target.value }))
                    }
                  />
                </Grid>
              </>
            )}
            {!groupMode && (
            <>
            <Grid item xs={12} sm={6}>
              <TextField
                label="Delivery Terms"
                fullWidth
                value={header.deliveryTerms}
                onChange={(e) =>
                  setHeader((h) => ({ ...h, deliveryTerms: e.target.value }))
                }
              />
            </Grid>
            <Grid item xs={12} sm={6}>
              <TextField
                label="Remarks"
                fullWidth
                value={header.remarks}
                helperText="Internal note — not printed on the PO PDF"
                onChange={(e) =>
                  setHeader((h) => ({ ...h, remarks: e.target.value }))
                }
              />
            </Grid>
            <Grid item xs={12}>
              {/* What the PDF will print — so a date in the terms is checked before saving. */}
              <Box
                sx={{
                  border: "1px solid #e2e8f0",
                  borderRadius: "8px",
                  px: 1.5,
                  py: 1,
                  bgcolor: "#f8fafc",
                }}
                data-testid="po-terms-summary"
              >
                <Typography
                  variant="caption"
                  sx={{ fontWeight: 700, color: "text.secondary" }}
                >
                  Terms &amp; Conditions ·{" "}
                  {terms.edited
                    ? "edited for this PO"
                    : `default ${PO_FORMAT_LABEL[poFormatType]} terms`}
                </Typography>
                <Typography
                  variant="body2"
                  data-testid="po-terms-text"
                  sx={{
                    whiteSpace: "pre-line",
                    color: PFMS.ink,
                    display: "-webkit-box",
                    WebkitLineClamp: 3,
                    WebkitBoxOrient: "vertical",
                    overflow: "hidden",
                  }}
                >
                  {effectiveTerms || "—"}
                </Typography>
              </Box>
            </Grid>
            </>
            )}
          </Grid>
        </Paper>

        {/* Items — by vendor, one card per vendor (one PO each) */}
        <Paper elevation={0} sx={{ ...(groupMode ? SECTION_COMPACT : SECTION), order: groupMode ? 1 : 0 }}>
          <Box
            sx={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              mb: groupMode ? 1 : 1.5,
            }}
          >
            <Typography
              sx={{
                fontWeight: groupMode ? 800 : 700,
                fontSize: groupMode ? "1.05rem" : undefined,
                color: groupMode ? "primary.dark" : "#b45309",
                display: "flex",
                alignItems: "center",
                gap: 1,
              }}
            >
              {groupMode ? <FileText size={18} /> : <Plus size={18} />}{" "}
              {groupMode
                ? `Items & Vendors${poGroups.length > 1 ? ` · ${poGroups.length} POs` : ""}`
                : `Items${approvedItemMode ? " (from selected approved items)" : ""}`}
            </Typography>
            {/* In approved-item mode the rows are driven by the picker, so no manual add. */}
            {!approvedItemMode && (
              <Button
                size="small"
                startIcon={<Plus size={15} />}
                onClick={addItem}
                variant="outlined"
              >
                Add Item
              </Button>
            )}
          </Box>

          {approvedItemMode && !selectedApprovedItems.length ? (
            <Typography
              variant="body2"
              color="text.secondary"
              sx={{ py: 3, textAlign: "center" }}
            >
              Select approved item(s) above to load them here.
            </Typography>
          ) : groupMode ? (
            renderVendorGroups()
          ) : isJsl ? (
            <>
              {/* JSL header row */}
              <Box
                sx={{
                  display: { xs: "none", md: "grid" },
                  gridTemplateColumns: JSL_GRID,
                  gap: 1,
                  px: 1,
                  mb: 0.5,
                }}
              >
                {[
                  "Grade",
                  "Width",
                  "Finish",
                  "SKU",
                  "Qty",
                  "Unit",
                  "Base Rate",
                  "Upfront Disc.",
                  "Bonanza Disc.",
                  "Final Price",
                  "Value",
                  "",
                ].map((h, i) => (
                  <Typography
                    key={i}
                    variant="caption"
                    sx={{
                      fontWeight: 700,
                      color: "text.secondary",
                      textTransform: "uppercase",
                      fontSize: "0.6rem",
                    }}
                  >
                    {h}
                  </Typography>
                ))}
              </Box>
              <Box sx={{ display: "flex", flexDirection: "column", gap: 1 }}>
                {items.map((it, idx) => {
                  const { finalPrice, value } = jslLineCalc(it);
                  // Came from the indent but no Jindal catalog rate matched, and no rate entered yet.
                  const rateMissing =
                    it.rateMatched === false &&
                    Boolean(it.itemName) &&
                    !(Number(it.baseRate) > 0);
                  return (
                    <Box
                      key={idx}
                      sx={{
                        display: "flex",
                        flexDirection: "column",
                        gap: 0.5,
                      }}
                    >
                      {/* Read-only item ref + name for rows from the approved-item picker. */}
                      {it.fromApprovedItem &&
                      (it.indentItemDisplayNumber || it.itemName) ? (
                        <Box
                          sx={{
                            display: "flex",
                            gap: 1,
                            alignItems: "baseline",
                            flexWrap: "wrap",
                            pl: { md: 1 },
                          }}
                        >
                          <Typography
                            variant="caption"
                            sx={{ color: "primary.main", fontWeight: 700 }}
                          >
                            {it.indentItemDisplayNumber}
                          </Typography>
                          <Typography variant="caption" color="text.secondary">
                            — {it.itemName}
                            {it.skuCode ? ` · SKU: ${it.skuCode}` : ""}
                          </Typography>
                        </Box>
                      ) : null}
                      <Box
                        sx={{
                          display: "grid",
                          gridTemplateColumns: { xs: "1fr", md: JSL_GRID },
                          gap: 1,
                          alignItems: "center",
                          p: { xs: 1.5, md: 0.5 },
                          px: { md: 1 },
                          borderRadius: "10px",
                          border: rateMissing
                            ? "1px solid"
                            : { xs: "1px solid", md: "none" },
                          borderColor: rateMissing ? "warning.main" : "divider",
                          bgcolor: rateMissing
                            ? alpha("#f59e0b", 0.06)
                            : "transparent",
                          "&:hover": {
                            bgcolor: rateMissing
                              ? alpha("#f59e0b", 0.1)
                              : alpha("#2563eb", 0.03),
                          },
                        }}
                      >
                        <TextField
                          size="small"
                          placeholder="Grade"
                          value={it.grade}
                          onChange={(e) =>
                            setItem(idx, { grade: e.target.value })
                          }
                        />
                        <TextField
                          size="small"
                          placeholder="Width"
                          value={it.width}
                          onChange={(e) =>
                            setItem(idx, { width: e.target.value })
                          }
                        />
                        <TextField
                          size="small"
                          placeholder="Finish"
                          value={it.finish}
                          onChange={(e) =>
                            setItem(idx, { finish: e.target.value })
                          }
                        />
                        {it.fromApprovedItem ? (
                          <Typography
                            variant="body2"
                            color="primary.main"
                            fontWeight={700}
                            sx={{ overflowWrap: "anywhere" }}
                          >
                            {it.skuCode || "—"}
                          </Typography>
                        ) : (
                          <TextField
                            size="small"
                            placeholder="SKU"
                            value={it.skuCode || ""}
                            onChange={(e) =>
                              setItem(idx, {
                                skuCode: e.target.value.toUpperCase(),
                              })
                            }
                          />
                        )}
                        <TextField
                          size="small"
                          type="number"
                          placeholder="0"
                          value={it.quantity}
                          onChange={(e) =>
                            setItem(idx, { quantity: e.target.value })
                          }
                          inputProps={{ min: 0, style: { textAlign: "right" } }}
                          sx={NO_SPIN}
                        />
                        <TextField
                          size="small"
                          select
                          value={it.unit}
                          onChange={(e) =>
                            setItem(idx, { unit: e.target.value })
                          }
                        >
                          {/* Always include the row's current unit even if it isn't one of the
                              standard options — vendor-master unit spellings vary (e.g. "MT",
                              "Kg"), and a value with no matching MenuItem would otherwise render
                              blank, hiding a unit that was actually fetched correctly. */}
                          {(JSL_UNITS.includes(it.unit) || !it.unit
                            ? JSL_UNITS
                            : [it.unit, ...JSL_UNITS]
                          ).map((u) => (
                            <MenuItem key={u} value={u}>
                              {u}
                            </MenuItem>
                          ))}
                        </TextField>
                        <TextField
                          size="small"
                          type="number"
                          placeholder="0.00"
                          value={it.baseRate}
                          onChange={(e) =>
                            setItem(idx, {
                              baseRate: e.target.value,
                              manual: true,
                            })
                          }
                          inputProps={{
                            min: 0,
                            step: 0.01,
                            style: { textAlign: "right" },
                          }}
                          sx={NO_SPIN}
                        />
                        <TextField
                          size="small"
                          type="number"
                          placeholder="0.00"
                          value={it.upfrontDiscount}
                          onChange={(e) =>
                            setItem(idx, { upfrontDiscount: e.target.value })
                          }
                          inputProps={{
                            min: 0,
                            step: 0.01,
                            style: { textAlign: "right" },
                          }}
                          sx={NO_SPIN}
                        />
                        <TextField
                          size="small"
                          type="number"
                          placeholder="0.00"
                          value={it.bonanzaDiscount}
                          onChange={(e) =>
                            setItem(idx, { bonanzaDiscount: e.target.value })
                          }
                          inputProps={{
                            min: 0,
                            step: 0.01,
                            style: { textAlign: "right" },
                          }}
                          sx={NO_SPIN}
                        />
                        <Typography
                          variant="body2"
                          sx={{
                            textAlign: "right",
                            fontVariantNumeric: "tabular-nums",
                          }}
                        >
                          {finalPrice.toFixed(2)}
                        </Typography>
                        <Typography
                          variant="body2"
                          sx={{
                            textAlign: "right",
                            fontWeight: 700,
                            fontVariantNumeric: "tabular-nums",
                          }}
                        >
                          {value.toFixed(2)}
                        </Typography>
                        <Tooltip title="Remove">
                          <span>
                            <IconButton
                              size="small"
                              color="error"
                              onClick={() =>
                                it.fromApprovedItem
                                  ? removeApprovedRow(idx)
                                  : removeItem(idx)
                              }
                              disabled={
                                !it.fromApprovedItem &&
                                items.length === 1 &&
                                !it.grade &&
                                !it.quantity
                              }
                            >
                              <Trash2 size={15} />
                            </IconButton>
                          </span>
                        </Tooltip>
                      </Box>
                      {rateMissing && (
                        <Box
                          sx={{
                            display: "flex",
                            alignItems: "center",
                            gap: 0.5,
                            pl: { md: 1 },
                          }}
                        >
                          <AlertTriangle size={13} color="#b45309" />
                          <Typography
                            variant="caption"
                            sx={{ color: "#b45309", fontWeight: 600 }}
                          >
                            Rate not found in {JSL_VENDOR_NAME} vendor master —
                            enter base rate manually
                          </Typography>
                        </Box>
                      )}
                    </Box>
                  );
                })}
              </Box>
            </>
          ) : (
            <>
              {/* OTHER header row */}
              <OtherHeaderRow />

              <Box sx={{ display: "flex", flexDirection: "column", gap: 1 }}>
                {items.map((it, idx) => {
                  const { taxable, tax, total } = lineCalc(it);
                  // Came from an indent / has an item, but no Vendor-Master rate matched and none entered yet.
                  const lk = it.rateLookup;
                  const lkStatus = lk?.status;
                  // The vendor has no usable rate for this item (none / no rate / other unit / duplicates).
                  const rateMissing =
                    [
                      LOOKUP.NONE,
                      LOOKUP.NO_RATE,
                      LOOKUP.UNIT_MISMATCH,
                      LOOKUP.AMBIGUOUS,
                    ].includes(lkStatus) &&
                    Boolean(it.itemName) &&
                    !(Number(it.rate) > 0);
                  // Item Name & SKU are read-only for any known item (approved-item / indent / edit / revise);
                  // only a brand-new blank "Add Item" row lets you type a name.
                  const nameLocked = Boolean(
                    it.fromApprovedItem || it.itemName,
                  );
                  // Flag a user override of the auto-filled Vendor-Master rate/GST.
                  const rateModified =
                    (it.autoRate != null &&
                      Number(it.rate) !== Number(it.autoRate)) ||
                    (it.autoGst != null &&
                      Number(it.gstRate) !== Number(it.autoGst));
                  const rc = rateChangeOf(it);
                  const rcStatus =
                    !rc.needsReason && it.rateChangeRequestNumber
                      ? RATE_STATUS[it.rateChangeStatus]
                      : null;
                  return (
                    <Box
                      key={it.rid || idx}
                      data-testid="po-line"
                      data-sku={it.skuCode || ""}
                      sx={{
                        display: "flex",
                        flexDirection: "column",
                        gap: 0.5,
                      }}
                    >
                      <Box
                        sx={{
                          display: "grid",
                          gridTemplateColumns: { xs: "1fr", md: OTHER_GRID },
                          gap: 1,
                          alignItems: "center",
                          p: { xs: 1.5, md: 0.5 },
                          px: { md: 1 },
                          borderRadius: "10px",
                          border: rateMissing
                            ? "1px solid"
                            : { xs: "1px solid", md: "none" },
                          borderColor: rateMissing ? "warning.main" : "divider",
                          bgcolor: rateMissing
                            ? alpha("#f59e0b", 0.06)
                            : "transparent",
                          "&:hover": {
                            bgcolor: rateMissing
                              ? alpha("#f59e0b", 0.1)
                              : alpha("#2563eb", 0.03),
                          },
                        }}
                      >
                        <Box sx={{ minWidth: 0 }}>
                          {nameLocked ? (
                            // Known item — name is read-only (no dropdown).
                            <Typography
                              variant="body2"
                              fontWeight={600}
                              sx={{ overflowWrap: "anywhere" }}
                            >
                              {it.itemName || "—"}
                            </Typography>
                          ) : (
                            <Autocomplete
                              freeSolo
                              options={vendorProducts}
                              getOptionLabel={(o) =>
                                typeof o === "string" ? o : o.productName || ""
                              }
                              value={it.itemName}
                              onInputChange={(_e, v, reason) => {
                                if (reason === "input")
                                  setItem(idx, { itemName: v });
                              }}
                              onChange={(_e, val) => {
                                if (val && typeof val === "object") {
                                  // The rate itself is fetched by the vendor-rate lookup (this row's
                                  // new SKU + unit is a new question) — never copied from the list.
                                  setItem(idx, {
                                    itemName: val.productName,
                                    skuCode: val.skuCode || "",
                                    skuId: val.skuId || "",
                                    unit: val.unit || it.unit,
                                    gstRate: val.gstRate ?? it.gstRate,
                                    hsn: val.hsn || "",
                                    manual: false,
                                    rateEdited: false,
                                    rateTyped: false,
                                    gstTyped: false,
                                  });
                                }
                              }}
                              renderInput={(params) => (
                                <TextField
                                  {...params}
                                  size="small"
                                  placeholder="Item / vendor product"
                                />
                              )}
                            />
                          )}
                          <Box
                            sx={{
                              display: "flex",
                              gap: 0.75,
                              alignItems: "center",
                              flexWrap: "wrap",
                            }}
                          >
                            {it.indentItemDisplayNumber ? (
                              <Typography
                                variant="caption"
                                sx={{
                                  color: "primary.main",
                                  fontWeight: 700,
                                  pl: 0.5,
                                }}
                              >
                                {it.indentItemDisplayNumber}
                              </Typography>
                            ) : null}
                            {rc.needsReason ? (
                              <Chip
                                size="small"
                                label="Needs approval"
                                data-testid="po-rate-needs-approval"
                                sx={{
                                  height: 18,
                                  fontSize: "0.6rem",
                                  fontWeight: 800,
                                  bgcolor: alpha("#dc2626", 0.12),
                                  color: "#b91c1c",
                                }}
                              />
                            ) : (
                              rateModified && (
                                <Chip
                                  size="small"
                                  label="Rate Modified"
                                  sx={{
                                    height: 18,
                                    fontSize: "0.6rem",
                                    fontWeight: 700,
                                    bgcolor: alpha("#f59e0b", 0.15),
                                    color: "#b45309",
                                  }}
                                />
                              )
                            )}
                            {isFirstRate(it) && (
                              <Chip
                                size="small"
                                label="New vendor rate"
                                data-testid="po-rate-new"
                                sx={{
                                  height: 18,
                                  fontSize: "0.6rem",
                                  fontWeight: 800,
                                  bgcolor: alpha("#2563eb", 0.1),
                                  color: "#1d4ed8",
                                }}
                              />
                            )}
                            {rcStatus && (
                              <Chip
                                size="small"
                                label={`${RATE_LINE_LABEL[it.rateChangeStatus] || rcStatus.label} · ${it.rateChangeRequestNumber}`}
                                data-testid="po-rate-change-status"
                                sx={{
                                  height: 18,
                                  fontSize: "0.6rem",
                                  fontWeight: 800,
                                  bgcolor: rcStatus.bg,
                                  color: rcStatus.color,
                                }}
                              />
                            )}
                          </Box>
                        </Box>
                        {nameLocked ? (
                          <Typography
                            variant="body2"
                            color="primary.main"
                            fontWeight={700}
                          >
                            {it.skuCode || "—"}
                          </Typography>
                        ) : (
                          <TextField
                            size="small"
                            placeholder="SKU"
                            value={it.skuCode}
                            onChange={(e) =>
                              setItem(idx, {
                                skuCode: e.target.value.toUpperCase(),
                              })
                            }
                          />
                        )}
                        <TextField
                          size="small"
                          type="number"
                          placeholder="0"
                          value={it.quantity}
                          onChange={(e) =>
                            setItem(idx, { quantity: e.target.value })
                          }
                          inputProps={{ min: 0, style: { textAlign: "right" } }}
                          sx={NO_SPIN}
                        />
                        {/* A line filled from an indent, vendor product or saved PO may say "Kg" —
                          shown and saved as KGS, the dropdown's spelling. */}
                        {/* The row's own unit is always an option (an indent bound to a
                          SKU's purchase unit says "BOX", not the list's "Box"), so the
                          select never shows blank for a unit it was actually given. */}
                        <TextField
                          size="small"
                          select
                          value={toKgsUnit(it.unit)}
                          onChange={(e) =>
                            setItem(idx, { unit: e.target.value })
                          }
                          inputProps={{ "data-testid": "po-line-unit" }}
                        >
                          {(UNITS.includes(toKgsUnit(it.unit)) || !it.unit
                            ? UNITS
                            : [toKgsUnit(it.unit), ...UNITS]
                          ).map((u) => (
                            <MenuItem key={u} value={u}>
                              {u}
                            </MenuItem>
                          ))}
                        </TextField>
                        <TextField
                          size="small"
                          type="number"
                          placeholder="0.00"
                          value={it.rate}
                          onChange={(e) =>
                            setItem(idx, {
                              rate: e.target.value,
                              manual: true,
                              rateEdited: true,
                              rateTyped: true,
                            })
                          }
                          inputProps={{
                            min: 0,
                            step: 0.01,
                            style: { textAlign: "right" },
                            "data-testid": "po-line-rate",
                          }}
                          sx={NO_SPIN}
                        />
                        <Autocomplete
                          freeSolo
                          disableClearable
                          size="small"
                          options={GST_PRESETS.map(String)}
                          value={
                            it.gstRate === "" || it.gstRate == null
                              ? ""
                              : String(it.gstRate)
                          }
                          onInputChange={(_e, v, reason) => {
                            const cleaned = v.replace(/[^\d.]/g, "");
                            // Only a genuine keystroke marks the row manual. MUI also fires
                            // 'reset'/'clear' on mount and on programmatic value changes (e.g.
                            // when the vendor-master auto-fill sets the GST); those must NOT
                            // flag the row, or auto-fill would be permanently blocked.
                            const patch = {
                              gstRate: cleaned === "" ? "" : Number(cleaned),
                            };
                            if (reason === "input") {
                              patch.manual = true;
                              patch.rateEdited = true;
                              patch.gstTyped = true;
                            }
                            setItem(idx, patch);
                          }}
                          renderInput={(params) => (
                            <TextField
                              {...params}
                              size="small"
                              placeholder="GST %"
                              inputProps={{
                                ...params.inputProps,
                                inputMode: "decimal",
                                style: { textAlign: "right" },
                              }}
                              InputProps={{
                                ...params.InputProps,
                                endAdornment: (
                                  <Typography
                                    variant="caption"
                                    sx={{ pr: 0.5, color: "text.secondary" }}
                                  >
                                    %
                                  </Typography>
                                ),
                              }}
                            />
                          )}
                        />
                        <Typography
                          variant="body2"
                          sx={{
                            textAlign: "right",
                            fontVariantNumeric: "tabular-nums",
                          }}
                        >
                          {taxable.toFixed(2)}
                        </Typography>
                        <Typography
                          variant="body2"
                          sx={{
                            textAlign: "right",
                            fontVariantNumeric: "tabular-nums",
                            color: "text.secondary",
                          }}
                        >
                          {tax.toFixed(2)}
                        </Typography>
                        <Typography
                          variant="body2"
                          sx={{
                            textAlign: "right",
                            fontWeight: 700,
                            fontVariantNumeric: "tabular-nums",
                          }}
                        >
                          {total.toFixed(2)}
                        </Typography>
                        <Tooltip title="Remove">
                          <span>
                            <IconButton
                              size="small"
                              color="error"
                              onClick={() =>
                                it.fromApprovedItem
                                  ? removeApprovedRow(idx)
                                  : removeItem(idx)
                              }
                              disabled={
                                !it.fromApprovedItem &&
                                items.length === 1 &&
                                !it.itemName
                              }
                            >
                              <Trash2 size={15} />
                            </IconButton>
                          </span>
                        </Tooltip>
                      </Box>
                      {lkStatus === LOOKUP.LOADING && (
                        <Typography
                          variant="caption"
                          data-testid="po-vendor-rate-loading"
                          sx={{
                            pl: { md: 1 },
                            color: "text.secondary",
                            fontWeight: 600,
                          }}
                        >
                          Fetching {vendor?.name || "the vendor"}'s rate…
                        </Typography>
                      )}
                      {lkStatus === LOOKUP.FOUND && (
                        <Typography
                          variant="caption"
                          data-testid="po-vendor-rate"
                          data-rate={lk.vendorRate}
                          sx={{
                            pl: { md: 1 },
                            color: "#0f766e",
                            fontWeight: 700,
                          }}
                        >
                          Vendor rate {fmtRate(lk.vendorRate)} /{" "}
                          {lk.unit || it.unit} — fetched from{" "}
                          {vendor?.name || "the Vendor Master"}
                        </Typography>
                      )}
                      {(lkStatus === LOOKUP.NONE ||
                        lkStatus === LOOKUP.NO_RATE) && (
                        <Box
                          sx={{
                            display: "flex",
                            alignItems: "flex-start",
                            gap: 0.5,
                            pl: { md: 1 },
                          }}
                        >
                          <AlertTriangle
                            size={13}
                            color="#b45309"
                            style={{ marginTop: 2, flexShrink: 0 }}
                          />
                          <Typography
                            variant="caption"
                            data-testid="po-rate-missing"
                            sx={{ color: "#b45309", fontWeight: 600 }}
                          >
                            No vendor rate configured for this item. Enter the
                            rate — it becomes {vendor?.name || "the vendor"}'s
                            first rate for it when the PO is approved.
                          </Typography>
                        </Box>
                      )}
                      {isLookupBlocked(it) && (
                        <Box
                          sx={{
                            display: "flex",
                            alignItems: "flex-start",
                            gap: 0.5,
                            pl: { md: 1 },
                          }}
                        >
                          <AlertTriangle
                            size={13}
                            color="#b91c1c"
                            style={{ marginTop: 2, flexShrink: 0 }}
                          />
                          <Typography
                            variant="caption"
                            data-testid="po-rate-blocked"
                            sx={{ color: "#b91c1c", fontWeight: 600 }}
                          >
                            {lk.message}
                          </Typography>
                        </Box>
                      )}
                      {lkStatus === LOOKUP.UNIT_MISMATCH && lk?.unitChange && !rc.needsReason && (
                        <Typography
                          variant="caption"
                          data-testid="po-unit-change-note"
                          sx={{ pl: { md: 1 }, color: "#b45309", fontWeight: 600 }}
                        >
                          {lk.message}
                        </Typography>
                      )}
                      {lkStatus === LOOKUP.ERROR && (
                        <Box
                          sx={{
                            display: "flex",
                            alignItems: "center",
                            gap: 1,
                            pl: { md: 1 },
                          }}
                        >
                          <Typography
                            variant="caption"
                            data-testid="po-rate-error"
                            sx={{ color: "#b91c1c", fontWeight: 600 }}
                          >
                            {lk.message}
                          </Typography>
                          <Button
                            size="small"
                            onClick={retryRates}
                            sx={{ textTransform: "none", py: 0 }}
                          >
                            Retry
                          </Button>
                        </Box>
                      )}
                      {rc.needsReason && (
                        <Box
                          sx={{
                            display: "flex",
                            flexDirection: { xs: "column", md: "row" },
                            alignItems: { md: "center" },
                            gap: 1,
                            pl: { md: 1 },
                          }}
                        >
                          <Typography
                            variant="caption"
                            data-testid="po-rate-change-hint"
                            sx={{
                              color: "#b91c1c",
                              fontWeight: 600,
                              flex: "1 1 50%",
                            }}
                          >
                            {rc.unitChange ? (
                              unitChangeHint(it, rc)
                            ) : (
                              <>
                                Vendor rate {fmtRate(rc.fetched)} →{" "}
                                {fmtRate(it.rate)} (
                                {fmtDiff(
                                  Number(it.rate) - rc.fetched,
                                  rc.fetched > 0
                                    ? ((Number(it.rate) - rc.fetched) /
                                        rc.fetched) *
                                        100
                                    : null,
                                )}
                                ). Goes to Rate Change Approvals — the PO can be
                                approved, and the vendor's rate changes, only once
                                it is approved.
                              </>
                            )}
                          </Typography>
                          <TextField
                            size="small"
                            required
                            label={rc.unitChange ? "Reason for unit change" : "Reason for rate change"}
                            value={it.rateChangeReason || ""}
                            onChange={(e) =>
                              setItem(idx, { rateChangeReason: e.target.value })
                            }
                            error={!String(it.rateChangeReason || "").trim()}
                            inputProps={{
                              maxLength: 500,
                              "data-testid": "po-rate-reason",
                            }}
                            sx={{ flex: "1 1 50%" }}
                          />
                        </Box>
                      )}
                      {(() => {
                        // Purchase unit → stock unit for this line's SKU, when it has one.
                        const sku = it.skuId
                          ? lineSkuById.get(String(it.skuId))
                          : null;
                        const rule = conversionRule(sku);
                        if (!rule) return null;
                        const c = skuConversion(sku);
                        const reversed = reversedRuleWarning(sku);
                        if (reversed) {
                          return (
                            <Typography
                              variant="caption"
                              data-testid="po-line-conversion"
                              sx={{
                                pl: { md: 1 },
                                fontWeight: 600,
                                color: "#b91c1c",
                              }}
                            >
                              {reversed}
                            </Typography>
                          );
                        }
                        const ok =
                          sameUnit(it.unit, c.purchaseUnit) ||
                          sameUnit(it.unit, c.stockUnit);
                        const qty = Number(it.quantity) || 0;
                        return (
                          <Typography
                            variant="caption"
                            data-testid="po-line-conversion"
                            sx={{
                              pl: { md: 1 },
                              fontWeight: 600,
                              color: ok ? "text.secondary" : "#b91c1c",
                            }}
                          >
                            {ok
                              ? `${rule}${sameUnit(it.unit, c.purchaseUnit) && qty > 0 ? ` · ${qty} ${it.unit} will stock as ${Math.round(qty * c.factor * 100) / 100} ${c.stockUnit}` : ""}`
                              : `${rule} — choose ${c.purchaseUnit} or ${c.stockUnit}; ${it.unit} cannot be converted`}
                          </Typography>
                        );
                      })()}
                    </Box>
                  );
                })}
              </Box>
            </>
          )}

          {/* Totals */}
          <Divider sx={{ my: 2 }} />
          <Box
            sx={{
              display: "flex",
              justifyContent: "flex-end",
              gap: 4,
              flexWrap: "wrap",
            }}
          >
            <Box sx={{ textAlign: "right" }}>
              <Typography
                variant="caption"
                color="text.secondary"
                fontWeight={700}
              >
                TOTAL TAXABLE VALUE
              </Typography>
              <Typography fontWeight={700}>{fmtINR(totals.taxable)}</Typography>
            </Box>
            <Box sx={{ textAlign: "right" }}>
              <Typography
                variant="caption"
                color="text.secondary"
                fontWeight={700}
              >
                {isJsl ? "GST @ 18%" : "GST"}
              </Typography>
              <Typography fontWeight={700}>{fmtINR(totals.tax)}</Typography>
            </Box>
            <Box sx={{ textAlign: "right" }}>
              <Typography
                variant="caption"
                color="primary.main"
                fontWeight={700}
              >
                {groupMode && poGroups.length > 1
                  ? "GRAND TOTAL · ALL POs"
                  : "GRAND TOTAL"}
              </Typography>
              <Typography variant="h6" fontWeight={800} color="primary.dark">
                {fmtINR(totals.grand)}
              </Typography>
            </Box>
          </Box>
        </Paper>
      </Box>

      {/* Footer */}
      <Divider />
      <Box
        sx={{
          p: 2,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          // The hint text takes the spare width and shrinks; the buttons keep their
          // natural width. When both cannot fit, the buttons drop to their own line.
          flexWrap: "wrap",
          gap: 1.5,
          bgcolor: "#fff",
        }}
      >
        <Box
          sx={{
            flex: "1 1 260px",
            minWidth: 0,
            px: 2,
            py: 1.1,
            borderRadius: "10px",
            bgcolor: alpha("#2563eb", 0.06),
            border: `1px solid ${alpha("#2563eb", 0.12)}`,
          }}
          data-testid="po-footer-summary"
        >
          <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
            <Info size={18} color="#2563eb" style={{ flexShrink: 0 }} />
            <Typography sx={{ fontWeight: 700, color: PFMS.ink, fontSize: "0.95rem" }}>
              {validItems.length} item{validItems.length === 1 ? "" : "s"}
              {groupMode && poGroups.length > 1 ? ` · ${poGroups.length} POs` : ""}
              {" · Total Amount: "}
              <Box component="span" sx={{ fontWeight: 800, color: "primary.dark" }}>{fmtINR(totals.grand)}</Box>
            </Typography>
          </Box>
          {isCreate && !groupMode && (
            <Typography
              variant="caption"
              color={canDirectSave ? "text.secondary" : "warning.dark"}
              display="block"
              data-testid="po-save-mode-note"
            >
              {canDirectSave
                ? "Save as Draft keeps it with you · Send for PO Release approves it now — it waits in 1.04 to be released · Save PO Directly also approves your own rate changes"
                : "Save as Draft keeps it with you · Send for PO Release approves it now — it waits in 1.04 to be released (a new-vendor PO or a rate change still needs approval first)"}
            </Typography>
          )}
          {rateChangeCount > 0 && (
            <Typography
              variant="caption"
              color="error.main"
              display="block"
              data-testid="po-rate-change-note"
            >
              {changeNoun(rateChangeCount, unitChangeCount)}{" "}
              will go to Rate Change Approvals
              {isCreate && canDirectSave
                ? " (Save PO Directly approves them now)"
                : " — the PO waits for them before it can be released"}
            </Typography>
          )}
        </Box>
        <Box
          sx={{
            display: "flex",
            flexWrap: "wrap",
            justifyContent: "flex-end",
            gap: 1.5,
            flex: "0 0 auto",
            maxWidth: "100%",
            ml: "auto",
            // One line per label — a button may wrap onto the next row, its text never.
            "& .MuiButton-root": { whiteSpace: "nowrap" },
          }}
        >
          <Button
            variant="outlined"
            onClick={() => onClose?.(false)}
            disabled={busy}
          >
            Cancel
          </Button>
          {/* By vendor, each vendor's card has its own Preview PDF. */}
          {!groupMode && (
            <Button
              variant="outlined"
              color="secondary"
              startIcon={
                previewing ? (
                  <CircularProgress size={16} color="inherit" />
                ) : (
                  <Eye size={16} />
                )
              }
              onClick={() => handlePreview()}
              disabled={busy}
            >
              Preview PDF
            </Button>
          )}
          {isCreate || isRevise ? (
            <>
              <Tooltip title="Keeps an editable draft (temporary DRAFT number) with you — nothing is sent until you send it for PO release.">
                <span>
                  <Button
                    variant="outlined"
                    startIcon={
                      pendingMode === "DRAFT" ? (
                        <CircularProgress size={16} color="inherit" />
                      ) : (
                        <Save size={16} />
                      )
                    }
                    onClick={() => handleSubmit("DRAFT")}
                    disabled={busy}
                  >
                    {manyPos
                      ? `Save ${poGroups.length} POs as Draft`
                      : "Save as Draft"}
                  </Button>
                </span>
              </Tooltip>
              <Tooltip title={groupMode && poGroups.length > 0 && !allReviewed
                ? `Tick every PO in the review checklist first (${reviewedCount} of ${poGroups.length} reviewed)`
                : "Approves the PO now and puts it in 1.04 to be released to the supplier. A new-vendor PO or a rate change still needs approval first."}>
                <span>
                  <Button
                    variant={canDirectSave && !isRevise ? "outlined" : "contained"}
                    startIcon={
                      pendingMode === "SUBMIT" ? (
                        <CircularProgress size={16} color="inherit" />
                      ) : (
                        <Send size={16} />
                      )
                    }
                    onClick={() => handleSubmit("SUBMIT")}
                    disabled={busy || (groupMode && poGroups.length > 0 && !allReviewed)}
                    data-testid="po-submit-for-approval"
                  >
                    {manyPos
                      ? `Send ${poGroups.length} POs for PO Release`
                      : "Send for PO Release"}
                  </Button>
                </span>
              </Tooltip>
              {canDirectSave && !isRevise && (
                <Tooltip title="Creates the PO as approved with its final PO number — ready to release. No separate approval step (MD only).">
                  <span>
                    <Button
                      variant="contained"
                      color="success"
                      startIcon={
                        pendingMode === "DIRECT" ? (
                          <CircularProgress size={16} color="inherit" />
                        ) : (
                          <CheckCircle2 size={16} />
                        )
                      }
                      onClick={() => handleSubmit("DIRECT")}
                      disabled={busy}
                    >
                      {manyPos
                        ? `Save ${poGroups.length} POs Directly`
                        : "Save PO Directly"}
                    </Button>
                  </span>
                </Tooltip>
              )}
            </>
          ) : (
            <>
              <Button
                variant={isEdit && awaitsSubmission(po) ? "outlined" : "contained"}
                startIcon={
                  saving && pendingMode !== "SUBMIT" ? (
                    <CircularProgress size={16} color="inherit" />
                  ) : (
                    <Save size={16} />
                  )
                }
                onClick={() => handleSubmit()}
                disabled={saving || previewing}
              >
                {isEdit && awaitsSubmission(po) ? "Save Draft" : "Save Changes"}
              </Button>
              {isEdit && awaitsSubmission(po) && (
                <Button
                  variant="contained"
                  startIcon={
                    pendingMode === "SUBMIT" ? (
                      <CircularProgress size={16} color="inherit" />
                    ) : (
                      <Send size={16} />
                    )
                  }
                  onClick={() => handleSubmit("SUBMIT")}
                  disabled={saving || previewing}
                  data-testid="po-save-and-submit"
                >
                  Save &amp; Send for PO Release
                </Button>
              )}
            </>
          )}
        </Box>
      </Box>

      {/* Draft PDF preview — temporary, never saved */}
      <PurchaseOrderPdfPreview
        open={previewOpen}
        onClose={closePreview}
        previewUrl={previewUrl}
      />

      <PoTermsDialog
        open={termsOpen}
        onClose={() => setTermsOpen(false)}
        onSave={saveTerms}
        initialText={effectiveTerms}
        defaultText={defaultTerms}
        formatLabel={PO_FORMAT_LABEL[poFormatType]}
        note="Printed on this PO's PDF — preview, download and release. Kept when you save the PO."
      />
      {/* By vendor: one vendor's own Terms & Conditions */}
      {(() => {
        const g = termsFor ? poGroups.find((x) => x.key === termsFor) : null;
        const t = g ? termsOfGroup(g) : null;
        // The card's own format decides which default terms apply (JSL for Jindal, Other for the rest).
        const gFmt = g ? groupFormat(g) : "OTHER";
        const def = termsDefaults?.[gFmt] || "";
        return (
          <PoTermsDialog
            open={Boolean(g)}
            onClose={() => setTermsFor(null)}
            onSave={(text) => {
              if (g) setGroupTerms(g, (h) => ({ ...h, terms: { text, edited: text !== def } }));
              setTermsFor(null);
            }}
            initialText={t?.terms?.edited ? t.terms.text : def}
            defaultText={def}
            formatLabel={PO_FORMAT_LABEL[gFmt]}
            subtitle={g?.vendor?.name || ""}
            note="Printed on this vendor's PO only. The other vendors' POs keep their own terms."
          />
        );
      })()}

      {/* Review before Send for PO Release / Save PO Directly */}
      {review && (() => {
        const list = groupMode
          ? poGroups.map((g) => ({ key: g.key, p: groupPayload(g), total: groupTotalOf(g), fmt: groupFormat(g) }))
          : [{ key: "one", p: buildPayload(), total: totals.grand }];
        const direct = review.saveMode === "DIRECT";
        const grand = list.reduce((s, x) => s + x.total, 0);
        const verb = isEdit ? "saved and sent for PO release" : direct ? "created and approved" : "sent for PO release";
        return (
          <Dialog open onClose={() => !busy && setReview(null)} maxWidth="md" fullWidth data-testid="po-review-dialog">
            <DialogTitle sx={{ fontWeight: 800 }}>
              Review {list.length === 1 ? "Purchase Order" : `${list.length} Purchase Orders`}
            </DialogTitle>
            <DialogContent dividers>
              <Typography variant="body2" sx={{ mb: 1.5 }} data-testid="po-review-summary">
                {list.length === 1 ? "1 PO" : `${list.length} POs — one per vendor —`} will be {verb}
                {" · "}{fmtINR(grand)}
                {direct
                  ? ". Each gets its final PO number now."
                  : ". Each is approved now and waits in 1.04 to be released — a new-vendor PO or a rate change still needs approval first."}
              </Typography>
              <Box sx={{ display: "flex", flexDirection: "column", gap: 1.25 }}>
                {list.map(({ key, p, total, fmt }, i) => (
                  <Box key={key} data-testid="po-review-row" sx={{ border: "1px solid #e2e8f0", borderRadius: "10px", p: 1.5 }}>
                    <Box sx={{ display: "flex", justifyContent: "space-between", gap: 1, flexWrap: "wrap" }}>
                      <Typography fontWeight={800}>
                        {list.length > 1 ? `PO ${i + 1} · ` : ""}{p.vendorName || "—"}
                        {fmt && (
                          <Box component="span" data-testid="po-review-format" sx={{ ml: 1, fontSize: "0.7rem", fontWeight: 800, color: fmt === "JSL" ? "#7c3aed" : "#475569" }}>
                            {PO_FORMAT_LABEL[fmt]} format
                          </Box>
                        )}
                      </Typography>
                      <Typography fontWeight={800} color="primary.dark">{fmtINR(total)}</Typography>
                    </Box>
                    <Typography variant="body2" color="text.secondary">
                      {p.items.map((it) => `${it.indentItemDisplayNumber || it.itemName} — ${it.itemName} × ${it.quantity} ${it.unit || ""}`.trim()).join(" · ")}
                    </Typography>
                    <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: "1fr 1fr" }, gap: 0.5, mt: 1 }}>
                      <Typography variant="caption"><b>Expected delivery:</b> {p.expectedDeliveryDate || "—"}{p.leadTimeDays != null ? ` (${p.leadTimeDays} days)` : ""}</Typography>
                      <Typography variant="caption"><b>Payment terms:</b> {p.paymentTerms || "—"}</Typography>
                      <Typography variant="caption" data-testid="po-review-delivery-terms"><b>Delivery terms:</b> {p.deliveryTerms || "—"}</Typography>
                      <Typography variant="caption" data-testid="po-review-remarks"><b>Remarks:</b> {p.remarks || "—"}</Typography>
                      <Typography variant="caption"><b>T&amp;C:</b> {p.termsAndConditions ? "edited for this PO" : "default terms"}</Typography>
                    </Box>
                  </Box>
                ))}
              </Box>
            </DialogContent>
            <DialogActions sx={{ p: 2, gap: 1 }}>
              <Button onClick={() => setReview(null)} disabled={busy}>Back to edit</Button>
              <Button
                variant="contained"
                color={direct ? "success" : "primary"}
                startIcon={busy ? <CircularProgress size={16} color="inherit" /> : direct ? <CheckCircle2 size={16} /> : <Send size={16} />}
                onClick={() => handleSubmit(review.saveMode, { confirmed: true })}
                disabled={busy}
                data-testid="po-review-confirm"
              >
                {direct ? "Confirm & Save Directly" : isEdit ? "Confirm & Send" : `Confirm & Send ${list.length === 1 ? "PO" : `${list.length} POs`} for Release`}
              </Button>
            </DialogActions>
          </Dialog>
        );
      })()}

      {/* "Create vendor & rate" under Add New Vendor: create a Vendor Master record (or add the item and its
          rate to one) for the one item it was opened for; the vendor is then picked for that item. */}
      <AddVendorForItemModal
        open={Boolean(addVendorFor)}
        onClose={() => setAddVendorFor(null)}
        items={addVendorFor ? [addVendorFor] : []}
        vendorOptions={vendorOptions}
        onAdded={(added) => {
          if (addVendorFor && added?._id)
            pickItemVendor(addVendorFor, String(added._id));
        }}
      />
    </Dialog>
  );
};

export default PurchaseOrderFormDrawer;
