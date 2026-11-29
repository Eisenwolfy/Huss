import type { Metadata } from "next";
import { MockGallery } from "@/components/mock/gallery";

export const metadata: Metadata = { title: "Interface mockups" };

export default function MockPage() {
  return <MockGallery />;
}
