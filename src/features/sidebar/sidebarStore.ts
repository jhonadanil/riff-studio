import { create } from "zustand";

export type Section = "camera" | "stems" | "ai";

/** Apartado abierto en la barra lateral (null: solo se ven los iconos). */
export const useSidebar = create<{ section: Section | null }>(() => ({ section: null }));

export const toggleSection = (section: Section) =>
  useSidebar.setState((s) => ({ section: s.section === section ? null : section }));
