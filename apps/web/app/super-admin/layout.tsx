import { PlatformShell } from "./platform-shell";

export default function SuperAdminLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <PlatformShell>{children}</PlatformShell>;
}
