import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { Layout } from "./components/Layout";
import { WalletProvider } from "./lib/wallet";
import { Landing } from "./pages/Landing";
import { Heroes } from "./pages/heroes/Heroes";
import { Exchange } from "./pages/Exchange";
import { StreamPage } from "./pages/StreamPage";
import { Create } from "./pages/Create";
import { Portfolio } from "./pages/Portfolio";
import { Verify } from "./pages/Verify";
import { Payroll } from "./pages/Payroll";
import { Swap } from "./pages/Swap";
import { Revenue } from "./pages/Revenue";
import { AttackLab } from "./pages/AttackLab";
import { DocsPage } from "./pages/docs/DocsPage";

export default function App() {
  return (
    <WalletProvider>
      <BrowserRouter>
        <Routes>
          <Route element={<Layout />}>
            <Route path="/" element={<Landing />} />
            <Route path="/heroes" element={<Heroes />} />
            <Route path="/exchange" element={<Exchange />} />
            <Route path="/market" element={<Navigate to="/exchange" replace />} />
            <Route path="/stream/:id" element={<StreamPage />} />
            <Route path="/create" element={<Create />} />
            <Route path="/portfolio" element={<Portfolio />} />
            <Route path="/verify" element={<Verify />} />
            <Route path="/payroll" element={<Payroll />} />
            <Route path="/swap" element={<Swap />} />
            <Route path="/revenue" element={<Revenue />} />
            <Route path="/attacks" element={<AttackLab />} />
            <Route path="/docs" element={<Navigate to="/docs/overview" replace />} />
            <Route path="/docs/:slug" element={<DocsPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </WalletProvider>
  );
}
