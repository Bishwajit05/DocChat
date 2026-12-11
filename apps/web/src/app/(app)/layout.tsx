import AppShell from "@/components/AppShell";
import { AppProvider } from "@/lib/app-state";

export default function SignedInLayout({ children }: { children: React.ReactNode }) {
  return (
    <AppProvider>
      <AppShell>{children}</AppShell>
    </AppProvider>
  );
}
