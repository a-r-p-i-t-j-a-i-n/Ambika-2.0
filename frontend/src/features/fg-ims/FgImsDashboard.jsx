// Finished Goods dashboard — the O2D / Purchase Dashboard layout on the live
// finished stock (features/ims-dashboard).
import React from 'react';
import StockImsDashboard from '../ims-dashboard/StockImsDashboard';
import ImsNavBar from '../ims-dashboard/ImsNavBar';
import { FG_ACCENT, FG_NAV } from './fgImsMeta';

const FgImsDashboard = () => (
  <>
    <ImsNavBar items={FG_NAV} accent={FG_ACCENT} />
    <StockImsDashboard module="fg" />
  </>
);

export default FgImsDashboard;
