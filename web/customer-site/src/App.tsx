import { lazy, Suspense } from "react";
import { Route, Routes } from "react-router-dom";
import { Header } from "./components/Header";
import { AuctionListPage } from "./pages/AuctionListPage";

const AuctionDetailPage = lazy(() =>
  import("./pages/AuctionDetailPage").then((m) => ({ default: m.AuctionDetailPage }))
);

export default function App() {
  return (
    <>
      <Header />
      <main style={{ flex: 1 }}>
        <Suspense fallback={<div className="container" style={{ padding: "32px 20px" }} />}>
          <Routes>
            <Route path="/" element={<AuctionListPage />} />
            <Route path="/auctions/:id" element={<AuctionDetailPage />} />
          </Routes>
        </Suspense>
      </main>
      <footer className="container" style={{ padding: "32px 20px", textAlign: "center" }}>
        <p className="dim mono" style={{ fontSize: 12 }}>
          Last Resort Pawnshop &middot; Gaborone Main &middot; Tlokweng
        </p>
      </footer>
    </>
  );
}
