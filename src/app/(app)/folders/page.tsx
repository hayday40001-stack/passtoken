"use client";
import { Suspense } from "react";
import { FoldersView } from "@/views/folders";
export default function Page() {
  return <Suspense><FoldersView /></Suspense>;
}
