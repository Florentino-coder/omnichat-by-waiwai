import { Card } from "@omnichat/ui";
import { MessageSquare } from "lucide-react";

export default function AuthLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <main className="flex h-dvh items-center justify-center overflow-y-auto bg-surface px-4 py-12 relative overflow-hidden">
      
      <Card className="relative z-10 w-[480px] max-w-[calc(100vw-32px)] p-8 border border-border bg-white/85 shadow-xl text-foreground rounded-xl">
        <div className="mb-8 flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary text-white shadow-md">
            <MessageSquare className="h-5.5 w-5.5" />
          </div>
          <div>
            <p className="font-heading text-base font-semibold tracking-tight text-foreground">
              ChatWai
            </p>
            <p className="text-xs text-muted-foreground">
              Customer service workspace
            </p>
          </div>
        </div>
        {children}
      </Card>
    </main>
  );
}
