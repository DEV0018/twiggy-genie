import type { Metadata, Viewport } from "next";
import { AppProvider } from "@/components/app";
import "./globals.css";

export const metadata: Metadata = { title: "Twiggy Genie", description: "Order food from any AI assistant, over MCP." };
export const viewport: Viewport = { themeColor: "#3a1540", width: "device-width", initialScale: 1 };
export default function Layout({ children }: { children: React.ReactNode }) {
  return <html lang="en"><body><AppProvider>{children}</AppProvider></body></html>;
}
