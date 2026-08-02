import { Route, Routes } from "react-router-dom";
import { Header } from "./components/Header";
import { AuctionDetailPage } from "./pages/AuctionDetailPage";
import { AuctionListPage } from "./pages/AuctionListPage";

export default function App() {
  return (
    <>
      <Header />
      <main style={{ flex: 1 }}>
        <Routes>
          <Route path="/" element={<AuctionListPage />} />
          <Route path="/auctions/:id" element={<AuctionDetailPage />} />
        </Routes>
      </main>
      <footer className="container" style={{ padding: "32px 20px", textAlign: "center" }}>
        <p className="dim mono" style={{ fontSize: 12 }}>
          Last Resort Pawnshop &middot; Gaborone Main &middot; Tlokweng
        </p>
      </footer>
    </>
  );
}
