import {
  Activity,
  Map,
  Home,
  Info,
  Bell,
  PhoneCall,
  ClipboardList,
  LifeBuoy,
  LayoutDashboard,
  Radar,
  BellRing,
  Siren,
  Boxes,
} from 'lucide-react';

export const CORE_NAV_ITEMS = [
  {
    name: 'Risk Assessment',
    path: '/assessment',
    icon: Activity,
    matchPaths: ['/assessment'],
    adminOnly: false,
  },
  {
    name: 'Disaster Map',
    path: '/map',
    icon: Map,
    matchPaths: ['/map'],
    adminOnly: false,
  },
  {
    name: 'Citizen Reporting',
    path: '/report',
    icon: ClipboardList,
    matchPaths: ['/report', '/citizen'],
    adminOnly: false,
  },
  {
    name: 'Government Dashboard',
    path: '/dashboard',
    icon: LayoutDashboard,
    matchPaths: ['/dashboard', '/gov'],
    adminOnly: true,
  },
];

export const CITIZEN_NAV_ITEMS = [
  {
    name: 'Home Dashboard',
    path: '/citizen/home',
    icon: Home,
    matchPaths: ['/citizen/home'],
  },
  {
    name: 'Disaster Information',
    path: '/assessment',
    icon: Info,
    matchPaths: ['/assessment', '/map'],
  },
  {
    name: 'Alerts & Notifications',
    path: '/citizen/alerts',
    icon: Bell,
    matchPaths: ['/citizen/alerts'],
  },
  {
    name: 'Emergency SOS',
    path: '/citizen/sos',
    icon: PhoneCall,
    matchPaths: ['/citizen/sos'],
    isEmergency: true,
  },
  {
    name: 'Report an Incident',
    path: '/report',
    icon: ClipboardList,
    matchPaths: ['/report'],
  },
  {
    name: 'Safety & Help',
    path: '/citizen/safety',
    icon: LifeBuoy,
    matchPaths: ['/citizen/safety'],
  },
];

export const GOVERNMENT_NAV_ITEMS = [
  {
    name: 'Dashboard Overview',
    path: '/dashboard',
    icon: LayoutDashboard,
    matchPaths: ['/dashboard'],
  },
  {
    name: 'Disaster Monitoring',
    path: '/gov/monitoring',
    icon: Radar,
    matchPaths: ['/gov/monitoring'],
  },
  {
    name: 'Alert Management',
    path: '/gov/alerts',
    icon: BellRing,
    matchPaths: ['/gov/alerts'],
  },
  {
    name: 'Rescue & Incident Management',
    path: '/gov/incidents',
    icon: Siren,
    matchPaths: ['/gov/incidents'],
  },
  {
    name: 'Resource Management',
    path: '/gov/resources',
    icon: Boxes,
    matchPaths: ['/gov/resources'],
  },
];
