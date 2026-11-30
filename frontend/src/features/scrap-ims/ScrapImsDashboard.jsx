// Scrap dashboard — the O2D / Purchase Dashboard layout on the coil cuts, scrap
// stock and scrap movements (features/ims-dashboard).
import React from 'react';
import ScrapImsBoard from '../ims-dashboard/ScrapImsBoard';
import ImsNavBar from '../ims-dashboard/ImsNavBar';
import { SCRAP_ACCENT, SCRAP_NAV } from './scrapImsMeta';

const ScrapImsDashboard = () => (
  <>
    <ImsNavBar items={SCRAP_NAV} accent={SCRAP_ACCENT} />
    <ScrapImsBoard />
  </>
);

export default ScrapImsDashboard;
