"use client";
import { Suspense } from "react";
import { VaultView } from "@/views/folders";
export default function Page() {
  return <Suspense><VaultView /></Suspense>;
}
