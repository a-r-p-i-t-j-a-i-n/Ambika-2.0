import React from 'react';
import { Box, Typography, Button, CircularProgress, Checkbox, FormControlLabel } from '@mui/material';
import { MapPin, RefreshCw } from 'lucide-react';
import { LOCATION_ERROR } from './getCurrentDeviceLocation';
import { LOCATION_STATE, SERVICE_ERROR } from './useSigningLocation';

const MESSAGES = {
  [LOCATION_ERROR.DENIED]: 'Location permission is required to include your signing location in the document. Please enable location access and try again.',
  [LOCATION_ERROR.UNAVAILABLE]: 'Your location is unavailable right now. Check that location services are on, then try again.',
  [LOCATION_ERROR.TIMEOUT]: 'The location request timed out. Please try again.',
  [LOCATION_ERROR.UNSUPPORTED]: 'This browser cannot share its location.',
  [LOCATION_ERROR.INSECURE]: 'Location needs a secure (HTTPS) connection.',
  [SERVICE_ERROR.GEOCODE_FAILED]: 'The location service is unavailable right now. Please try again.',
  [SERVICE_ERROR.CITY_UNRESOLVED]: 'Unable to resolve the city for your location. Please try again.',
  [SERVICE_ERROR.UNKNOWN]: 'Could not detect your location. Please try again.',
};

/**
 * Compact "Signing Location" row for the signing / approval confirmation: the detected
 * city (to verify before confirming), a refresh button, and — only when detection fails —
 * the reason, a retry, and an explicit "continue without a location" choice (the PDF then
 * prints no location). The place is never editable here. `loc` is useSigningLocation().
 */
const SigningLocationPreview = ({ loc, testId = 'signing-location' }) => {
  if (!loc || loc.stage === LOCATION_STATE.IDLE) return null;
  const place = loc.place;
  const ready = loc.stage === LOCATION_STATE.READY;
  const failed = loc.stage === LOCATION_STATE.ERROR;
  const text = [place?.city, place?.state].filter(Boolean).join(', ');

  return (
    <Box data-testid={testId} data-state={loc.stage} sx={{ border: '1px solid', borderColor: failed ? 'warning.light' : 'divider', borderRadius: 1, px: 1.5, py: 1, bgcolor: failed ? 'warning.50' : 'background.paper' }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
        <MapPin size={16} aria-hidden />
        <Typography sx={{ fontSize: '0.75rem', fontWeight: 700, color: 'text.secondary', textTransform: 'uppercase', letterSpacing: 0.4 }}>Signing location</Typography>
        <Box sx={{ flex: 1, minWidth: 120 }}>
          {loc.detecting && (
            <Typography component="span" data-testid={`${testId}-detecting`} sx={{ fontSize: '0.85rem', display: 'inline-flex', alignItems: 'center', gap: 1 }}>
              <CircularProgress size={13} /> Detecting location…
            </Typography>
          )}
          {ready && <Typography component="span" data-testid={`${testId}-city`} sx={{ fontSize: '0.9rem', fontWeight: 700 }}>{text}</Typography>}
          {failed && <Typography component="span" sx={{ fontSize: '0.85rem', fontWeight: 600 }}>Location not available</Typography>}
        </Box>
        {!loc.detecting && (
          <Button size="small" startIcon={<RefreshCw size={13} />} onClick={loc.refresh} data-testid={`${testId}-refresh`} sx={{ textTransform: 'none', fontWeight: 700 }}>
            {failed ? 'Retry' : 'Refresh location'}
          </Button>
        )}
      </Box>

      {ready && loc.lowAccuracy && (
        <Typography data-testid={`${testId}-low-accuracy`} sx={{ mt: 0.5, fontSize: '0.78rem', color: 'warning.dark' }}>
          Low location accuracy (about ±{Math.round(place.accuracy)} m) — the city shown may be off. Refresh for a better fix.
        </Typography>
      )}

      {failed && (
        <>
          <Typography data-testid={`${testId}-error`} sx={{ mt: 0.5, fontSize: '0.8rem', color: 'warning.dark' }}>
            {MESSAGES[loc.code] || MESSAGES[SERVICE_ERROR.UNKNOWN]}
          </Typography>
          {loc.code === SERVICE_ERROR.UNKNOWN && (loc.status || loc.message) && (
            <Typography data-testid={`${testId}-error-detail`} sx={{ mt: 0.25, fontSize: '0.72rem', color: 'text.secondary' }}>
              Details: {[loc.status && (loc.status === 'FETCH_ERROR' ? 'could not reach the server' : `server answered ${loc.status}`), loc.message].filter(Boolean).join(' — ')}
            </Typography>
          )}
          <FormControlLabel sx={{ mt: 0.5, mb: -0.5 }}
            control={<Checkbox size="small" checked={loc.skip} onChange={(e) => loc.setSkip(e.target.checked)} inputProps={{ 'data-testid': `${testId}-skip` }} />}
            label={<Typography sx={{ fontSize: '0.8rem' }}>Continue without a signing location — the signed PDF will not show one</Typography>} />
        </>
      )}
    </Box>
  );
};

export default SigningLocationPreview;
