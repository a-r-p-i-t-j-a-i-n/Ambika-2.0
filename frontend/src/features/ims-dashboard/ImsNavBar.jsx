// The module's own IMS tabs (Dashboard · Stock · Stock In …), pinned above the
// dashboard as on every other IMS screen.
import React from 'react';
import { Box } from '@mui/material';
import { ImsNav } from '../ims/imsMeta';

const ImsNavBar = ({ items, accent }) => (
  <Box sx={{ position: 'sticky', top: 0, zIndex: 6, bgcolor: '#fff' }}>
    <ImsNav items={items} accent={accent} />
  </Box>
);

export default ImsNavBar;
