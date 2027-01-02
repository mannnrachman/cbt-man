import { getPenyimpananServer } from "@/lib/server/files/functions";
import { useDetail } from "./detail";

export const usePenyimpanan = () => useDetail(["penyimpanan"], getPenyimpananServer);
