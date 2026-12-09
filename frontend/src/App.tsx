import { ReactNode } from "react";
import { Navigate, Route, Routes, useLocation } from "react-router-dom";
import { useAuth } from "./lib/util";
import Landing from "./pages/Landing";
import TableQRCodes from "./pages/TableQRCodes";
import DinerApp from "./pages/DinerApp";
import PaymentReturn from "./pages/PaymentReturn";
import MockKhalti from "./pages/MockKhalti";
import StaffLogin from "./pages/StaffLogin";
import Kitchen from "./pages/Kitchen";
import StaffOrder from "./pages/StaffOrder";
import Manager from "./pages/Manager";
import StaffShell from "./components/StaffShell";

function RequireRole({ roles, children }: { roles: string[]; children: ReactNode }) {
  const { me, loading, has } = useAuth();
  const loc = useLocation();
  if (loading) return <div className="center-screen"><div className="spinner" /></div>;
  if (!me) return <Navigate to="/staff/login" replace state={{ from: loc.pathname }} />;
  if (!has(...roles))
    return (
      <StaffShell>
        <div className="empty">
          <div className="empty-icon">🔒</div>
          <h2>No access</h2>
          <p>Your role ({me.roles.join(", ")}) cannot open this screen.</p>
        </div>
      </StaffShell>
    );
  return <StaffShell>{children}</StaffShell>;
}

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<Landing />} />
      <Route path="/tables" element={<TableQRCodes />} />
      <Route path="/t/:token" element={<DinerApp />} />
      <Route path="/payment/return" element={<PaymentReturn />} />
      <Route path="/mock-khalti" element={<MockKhalti />} />
      <Route path="/staff/login" element={<StaffLogin />} />
      <Route path="/kitchen" element={<RequireRole roles={["kitchen", "manager"]}><Kitchen /></RequireRole>} />
      <Route path="/staff/order" element={<RequireRole roles={["server", "manager"]}><StaffOrder /></RequireRole>} />
      <Route path="/manager/*" element={<RequireRole roles={["manager"]}><Manager /></RequireRole>} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
