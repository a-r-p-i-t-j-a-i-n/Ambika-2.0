// Consumables & Packaging dashboard — the O2D / Purchase Dashboard layout on
// this IMS's live stock (features/ims-dashboard).
import React from 'react';
import StockImsDashboard from '../ims-dashboard/StockImsDashboard';
import ImsNavBar from '../ims-dashboard/ImsNavBar';
import { IMS_NAV } from './imsMeta';

const ImsDashboard = () => (
  <>
    <ImsNavBar items={IMS_NAV} />
    <StockImsDashboard module="ims" />
  </>
);

export default ImsDashboard;
