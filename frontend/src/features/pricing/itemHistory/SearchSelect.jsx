// A compact, type-to-search dropdown for every Item History filter.
// value '' = "all" (nothing picked). A picked value tints the field teal.
import React from 'react';
import { Autocomplete, TextField } from '@mui/material';

export default function SearchSelect({ value, onChange, options, allLabel, width = 170, testId, label }) {
  const selected = options.find((o) => o.value === value) || null;
  const active = !!selected;
  return (
    <Autocomplete
      size="small"
      options={options}
      value={selected}
      onChange={(_, o) => onChange(o ? o.value : '')}
      getOptionLabel={(o) => o?.label || ''}
      isOptionEqualToValue={(a, b) => a.value === b.value}
      autoHighlight
      clearOnEscape
      noOptionsText="No match"
      data-testid={testId}
      renderOption={(props, o) => <li {...props} key={o.value} title={o.label}>{o.label}</li>}
      componentsProps={{ paper: { sx: { fontSize: 12.5, fontWeight: 600, borderRadius: '12px', mt: 0.5, boxShadow: '0 14px 34px rgba(15,31,77,.16)', border: '1px solid #e2e8f0', '& .MuiAutocomplete-option': { minHeight: 34, '&.Mui-focused': { bgcolor: '#eff6ff' }, '&[aria-selected="true"]': { bgcolor: '#dbeafe !important', color: '#1d4ed8' } } } } }}
      sx={{
        width,
        flex: 'none',
        '& .MuiOutlinedInput-root': {
          height: 36, borderRadius: '10px', fontSize: 12.5, fontWeight: 700, py: '0 !important', pl: '10px !important',
          bgcolor: active ? '#dbeafe' : '#fff', color: active ? '#1d4ed8' : '#0f1f4d',
          transition: 'background .15s, box-shadow .15s',
          '& fieldset': { borderColor: active ? '#93c5fd' : '#dbe3ef' },
          '&:hover fieldset': { borderColor: active ? '#2dd4bf' : '#94b4e8' },
          '&.Mui-focused fieldset': { borderColor: '#3b82f6', borderWidth: 1.5 },
          '&.Mui-focused': { boxShadow: '0 0 0 3px rgba(20,184,166,.15)' },
        },
        '& .MuiAutocomplete-input': { p: '0 !important', '&::placeholder': { color: '#334155', opacity: 1 } },
        '& .MuiAutocomplete-endAdornment': { right: '6px !important' },
        '& .MuiSvgIcon-root': { fontSize: 18, color: active ? '#1d4ed8' : '#64748b' },
      }}
      renderInput={(p) => (
        <TextField
          {...p}
          placeholder={allLabel}
          inputProps={{ ...p.inputProps, 'aria-label': label || allLabel, 'data-testid': testId ? `${testId}-input` : undefined }}
        />
      )}
    />
  );
}
