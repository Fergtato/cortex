import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { DialogProvider, RouterProvider } from "@cortex/core";
import { installKeyboardInset, installPhoneMode } from "hexium";
import "hexium/styles.css";
import "hexium/shell.css";
import "./app.css";
import "hexium/phone.css";
import { AuthGate } from "./AuthGate";
import { ModuleProviders } from "./modules";
import { Shell } from "./Shell";
import { ImagePicking } from "./ImagePicking";
import { ThemeApplier } from "./ThemeApplier";

const queryClient = new QueryClient({
  defaultOptions: { queries: { refetchOnWindowFocus: false, retry: 1 } },
});

installPhoneMode();
installKeyboardInset();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider>
        <DialogProvider>
          <AuthGate>
            <ThemeApplier />
            <ModuleProviders>
              <Shell />
              <ImagePicking />
            </ModuleProviders>
          </AuthGate>
        </DialogProvider>
      </RouterProvider>
    </QueryClientProvider>
  </StrictMode>,
);
