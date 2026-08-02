import { Navigate, Route, HashRouter, Routes } from "react-router-dom";
import "./App.css";
import { AuthProvider } from "./context/AuthContext";
import { ProtectedRoute } from "./components/ProtectedRoute";
import { Layout } from "./components/Layout";
import { LoginPage } from "./pages/LoginPage";
import { AuctionsListPage } from "./pages/AuctionsListPage";
import { AuctionCreatePage } from "./pages/AuctionCreatePage";
import { AuctionDetailPage } from "./pages/AuctionDetailPage";
import { BroadcastsPage } from "./pages/BroadcastsPage";
import { PaymentsPage } from "./pages/PaymentsPage";
import { ActivityPage } from "./pages/ActivityPage";

function App() {
  return (
    <AuthProvider>
      <HashRouter>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route
            element={
              <ProtectedRoute>
                <Layout />
              </ProtectedRoute>
            }
          >
            <Route path="/auctions" element={<AuctionsListPage />} />
            <Route path="/auctions/new" element={<AuctionCreatePage />} />
            <Route path="/auctions/:id" element={<AuctionDetailPage />} />
            <Route path="/broadcasts" element={<BroadcastsPage />} />
            <Route path="/payments" element={<PaymentsPage />} />
            <Route path="/activity" element={<ActivityPage />} />
          </Route>
          <Route path="*" element={<Navigate to="/auctions" replace />} />
        </Routes>
      </HashRouter>
    </AuthProvider>
  );
}

export default App;
