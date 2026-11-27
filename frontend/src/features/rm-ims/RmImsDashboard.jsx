// Raw Material dashboard — the O2D / Purchase Dashboard layout on the live coil
// and circle stock (features/ims-dashboard).
import React from 'react';
import StockImsDashboard from '../ims-dashboard/StockImsDashboard';
import ImsNavBar from '../ims-dashboard/ImsNavBar';
import { RM_NAV } from './rmImsMeta';

const RmImsDashboard = () => (
  <>
    <ImsNavBar items={RM_NAV} />
    <StockImsDashboard module="rm" />
  </>
);

export default RmImsDashboard;
