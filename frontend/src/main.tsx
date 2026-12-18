import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import "@fontsource/ibm-plex-mono/400.css";
import "@fontsource/ibm-plex-mono/500.css";
import "@fontsource-variable/vazirmatn";
import "./global.css";
import { AppShell } from "./AppShell";
import { HomePage } from "./pages/Home";
import { OverviewPage } from "./pages/Overview";
import { CustomersPage } from "./pages/Customers";
import { Customer360Page } from "./pages/Customer360";
import { ProductsPage } from "./pages/Products";
import { ProductDetailPage } from "./pages/ProductDetail";
import { CopilotPage } from "./pages/Copilot";
import { LotsPage } from "./pages/Lots";
import { ExplorePage, ExploreCustomerPage } from "./pages/Explore";
import { BacktestPage } from "./pages/Backtest";
import { RepsPage, RepBriefingPage } from "./pages/Reps";
import { VocPage } from "./pages/Voc";
import { AsOfProvider } from "./AsOfContext";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <AsOfProvider>
    <BrowserRouter>
      <Routes>
        <Route element={<AppShell />}>
          <Route path="/" element={<Navigate to="/overview" replace />} />
          <Route path="/overview" element={<OverviewPage />} />
          <Route path="/home" element={<HomePage />} />
          <Route path="/customers" element={<CustomersPage />} />
          <Route path="/customers/:id" element={<Customer360Page />} />
          <Route path="/products" element={<ProductsPage />} />
          <Route path="/products/:id" element={<ProductDetailPage />} />
          <Route path="/lots" element={<LotsPage />} />
          <Route path="/copilot" element={<CopilotPage />} />
          <Route path="/explore" element={<ExplorePage />} />
          <Route path="/explore/backtest" element={<BacktestPage />} />
          <Route path="/explore/reps" element={<RepsPage />} />
          <Route path="/explore/reps/:id" element={<RepBriefingPage />} />
          <Route path="/explore/voc" element={<VocPage />} />
          <Route path="/explore/:id" element={<ExploreCustomerPage />} />
          <Route path="*" element={<Navigate to="/explore" replace />} />
        </Route>
      </Routes>
    </BrowserRouter>
    </AsOfProvider>
  </StrictMode>,
);
