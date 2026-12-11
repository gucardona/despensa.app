import { Navigate, Route, Routes } from "react-router";
import { Dieta } from "../pages/Dieta";
import { Pantry } from "../pages/Pantry";
import { Lista } from "../pages/Lista";
import { Login } from "../pages/Login";
import { Settings } from "../pages/Settings";
import { Shell } from "./Shell";

export function App() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route element={<Shell />}>
        <Route index element={<Lista />} />
        <Route path="em-casa" element={<Pantry />} />
        <Route path="dieta" element={<Dieta />} />
        <Route path="ajustes/:section?" element={<Settings />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
