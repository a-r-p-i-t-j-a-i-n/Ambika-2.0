import React from 'react';
import { Box, Typography, Paper, Button, CircularProgress } from '@mui/material';
import { ArrowRight } from 'lucide-react';
import { alpha } from '@mui/material/styles';
import { PFMS, pfmsNextStepStickySx, NEXT_STEP_CLASS } from '../pfmsTheme';

const TONE = {
  info:    { bg: alpha('#2563eb', 0.07), border: alpha('#2563eb', 0.35), fg: '#1d4ed8' },
  success: { bg: alpha('#16a34a', 0.08), border: alpha('#16a34a', 0.35), fg: '#15803d' },
  warn:    { bg: alpha('#f59e0b', 0.1),  border: alpha('#f59e0b', 0.45), fg: '#b45309' },
  error:   { bg: alpha('#dc2626', 0.08), border: alpha('#dc2626', 0.35), fg: '#b91c1c' },
};

/**
 * Shared "Next Step" call-to-action banner for Purchase FMS detail pages.
 * Consolidates what were four byte-identical copies (Indent, Material
 * Follow-up, GRN, Incoming QC detail pages) plus newly-added ones (Proforma
 * Invoice, Vendor Invoice, Voucher, Tally Entry, Final Payment).
 *
 * Each page still computes its OWN `step` object from its OWN status fields
 * (`{ tone, title, desc?, primary?: {label, icon, onClick, disabled, loading},
 * secondary?: {label, onClick, disabled} }`) — this component only renders
 * it, so no business/workflow rule lives here, only presentation.
 *
 * Placement (client request): every page renders this card at the BOTTOM,
 * after all its sections and before its (hidden) dialogs, and the card STICKS
 * to the bottom of the screen while the page scrolls under it — so the next
 * action is always in reach. Once you scroll to the end it simply sits in its
 * own place after the last section, so it never covers any content.
 *
 * Sticky only works against the card's own parent box, so the card must be a
 * direct child of the page's main container (every page does that). A page
 * that hosts another page's card (Vendor Invoice → embedded Voucher) gives it
 * a sticky slot instead — see pfmsNextStepStickySx (pfmsTheme.js).
 *
 * On a short page (nothing to scroll) the wrapper's `margin-top: auto` puts
 * the card at the screen bottom too — pfmsPageSx turns the page into a column
 * only when it holds this card. The wrapper's top padding is the gap above
 * the card.
 *
 * The tint is layered over white, so content scrolling underneath never shows
 * through the card.
 */
const STUCK_SHADOW = '0 -6px 20px rgba(15, 31, 77, 0.10), 0 2px 6px rgba(15, 31, 77, 0.06)';

const NextStepBanner = ({ step, sticky = true }) => {
  if (!step) return null;
  const t = TONE[step.tone] || TONE.info;
  return (
    <Box className={sticky ? NEXT_STEP_CLASS : undefined} sx={{ mt: 'auto', pt: 2.5, ...(sticky ? pfmsNextStepStickySx : {}) }}>
    <Paper elevation={0} data-testid="next-step-card" sx={{
      p: { xs: 1.5, sm: 2 }, borderRadius: '8px', border: '1px solid', borderColor: t.border,
      bgcolor: PFMS.surface, backgroundImage: `linear-gradient(${t.bg}, ${t.bg})`,
      boxShadow: sticky ? STUCK_SHADOW : 'none',
      display: 'flex', alignItems: 'center', gap: { xs: 1.25, sm: 2 }, flexWrap: 'wrap',
    }}>
      {/* On a phone the pinned card stays compact (title + buttons): the arrow
          and the description are shown from tablet width up. */}
      <Box sx={{ width: 40, height: 40, borderRadius: '8px', display: { xs: 'none', sm: 'grid' }, placeItems: 'center', bgcolor: PFMS.surface, color: t.fg, flexShrink: 0 }}>
        <ArrowRight size={20} />
      </Box>
      {/* 220px flex BASIS, not just a min-width: with the default `auto` basis
          the line-wrap measured this block at its unwrapped one-line width, so
          a long description pushed the text under the icon (narrow screens)
          or the buttons onto a row of their own (desktop). */}
      <Box sx={{ flex: '1 1 220px', minWidth: 0 }}>
        <Typography sx={{ fontSize: '0.68rem', fontWeight: 800, letterSpacing: 0.6, textTransform: 'uppercase', color: t.fg }}>Next Step</Typography>
        <Typography sx={{ fontWeight: 800, color: 'text.primary' }}>{step.title}</Typography>
        {step.desc && <Typography variant="body2" color="text.secondary" sx={{ display: { xs: 'none', sm: 'block' } }}>{step.desc}</Typography>}
      </Box>
      <Box sx={{ display: 'flex', gap: 1.5, flexWrap: 'wrap', width: { xs: '100%', sm: 'auto' }, '& .MuiButtonBase-root': { width: { xs: '100%', sm: 'auto' } } }}>
        {step.secondary && (
          <Button variant="outlined" disabled={step.secondary.disabled} onClick={step.secondary.onClick}>{step.secondary.label}</Button>
        )}
        {step.primary && (
          <Button
            variant="contained"
            startIcon={step.primary.loading ? <CircularProgress size={14} color="inherit" /> : step.primary.icon}
            disabled={step.primary.disabled || step.primary.loading}
            onClick={step.primary.onClick}
          >
            {step.primary.label}
          </Button>
        )}
      </Box>
    </Paper>
    </Box>
  );
};

export default NextStepBanner;
