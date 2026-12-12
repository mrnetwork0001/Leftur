import { BrowserRouter, Route, Routes } from "react-router-dom";
import { Layout } from "./components/Layout";
import { WalletProvider } from "./lib/wallet";
import { Landing } from "./pages/Landing";
import { Market } from "./pages/Market";
import { Create } from "./pages/Create";
import { Portfolio } from "./pages/Portfolio";
import { Verify } from "./pages/Verify";

export default function App() {
  return (
    <WalletProvider>
      <BrowserRouter>
        <Routes>
          <Route element={<Layout />}>
            <Route path="/" element={<Landing />} />
            <Route path="/market" element={<Market />} />
            <Route path="/create" element={<Create />} />
            <Route path="/portfolio" element={<Portfolio />} />
            <Route path="/verify" element={<Verify />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </WalletProvider>
  );
}
