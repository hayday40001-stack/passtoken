"use client";
import { Suspense } from "react";
import { TrashView } from "@/views/folders";
export default function Page() {
  return <Suspense><TrashView /></Suspense>;
}
