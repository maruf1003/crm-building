import { Navigate, Route, Routes } from 'react-router-dom'
import { useAuth } from './auth/AuthContext'
import Layout from './components/Layout'
import { BootScreen, Spinner } from './components/ui'
import Login from './pages/Login'
import Projects from './pages/Projects'
import ProjectDetail from './pages/ProjectDetail'
import Apartments from './pages/Apartments'
import Clients from './pages/Clients'
import ClientDetail from './pages/ClientDetail'
import Sales from './pages/Sales'
import SaleNew from './pages/SaleNew'
import SaleDetail from './pages/SaleDetail'
import Schedule from './pages/Schedule'
import Payments from './pages/Payments'
import Reports from './pages/Reports'
import { lazy, Suspense, type ReactNode } from 'react'

const Dashboard = lazy(() => import('./pages/Dashboard'))
const BlockDetail = lazy(() => import('./pages/BlockDetail'))
const Present = lazy(() => import('./pages/Present'))
const MyCabinet = lazy(() => import('./pages/MyCabinet'))
const ContractPrint = lazy(() => import('./pages/ContractPrint'))

function Private({ children }: { children: ReactNode }) {
  const { user, ready } = useAuth()
  if (!ready) return <BootScreen />
  return user ? <Suspense fallback={<Spinner />}>{children}</Suspense> : <Navigate to="/login" replace />
}

function SellerOnly({ children }: { children: ReactNode }) {
  const { canWrite } = useAuth()
  return canWrite ? <>{children}</> : <Navigate to="/" replace />
}

export default function App() {
  const { user } = useAuth()
  if (user?.role === 'client')
    return (
      <Routes>
        {/* /login остаётся, пока проигрывается анимация успешного входа, затем Login уводит на «/» → /my */}
        <Route path="/login" element={<Login />} />
        <Route path="/my" element={<Private><MyCabinet /></Private>} />
        <Route path="*" element={<Navigate to="/my" replace />} />
      </Routes>
    )
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/present/:id" element={<Private><Present /></Private>} />
      <Route path="/sales/:id/contract" element={<Private><ContractPrint /></Private>} />
      <Route element={<Private><Layout /></Private>}>
        <Route index element={<Dashboard />} />
        <Route path="projects" element={<Projects />} />
        <Route path="projects/:id" element={<ProjectDetail />} />
        <Route path="blocks/:id" element={<BlockDetail />} />
        <Route path="apartments" element={<Apartments />} />
        <Route path="clients" element={<Clients />} />
        <Route path="clients/:id" element={<ClientDetail />} />
        <Route path="sales" element={<Sales />} />
        <Route path="sales/new" element={<SellerOnly><SaleNew /></SellerOnly>} />
        <Route path="sales/:id" element={<SaleDetail />} />
        <Route path="schedule" element={<Schedule />} />
        <Route path="payments" element={<Payments />} />
        <Route path="reports" element={<Reports />} />
        <Route path="my" element={<Navigate to="/" replace />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  )
}
