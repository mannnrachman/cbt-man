import { createServerFn } from "@tanstack/react-start";
import { prisma } from "../db/prisma";
import { DataError } from "../db/galat";
import { requireCaller, seedIfNeeded } from "../db/auth";
import { buildSnapshotForUser } from "../repos/snapshot";
import { buildPublicBootConfig } from "../repos/mappers";
import { ZONA_BAWAAN } from "@/lib/cbt/time";

export const getCbtSnapshot = createServerFn({ method: "GET" }).handler(
	async () => {
		await seedIfNeeded();
		const caller = await requireCaller();
		if (!caller) throw new DataError("Unauthorized");
		const snapshot = await buildSnapshotForUser(caller);
		return { ...snapshot, serverNow: Date.now() };
	},
);

/** Dipakai setiap halaman sebelum jam apa pun ditulis, juga saat server merender. */
export const getZonaWaktuServer = createServerFn({ method: "GET" }).handler(async () => {
	const row = await prisma.appConfig.findUnique({ where: { id: "app" }, select: { zonaWaktu: true } });
	return row?.zonaWaktu ?? ZONA_BAWAAN;
});

export const getPublicBootConfigServer = createServerFn({
	method: "GET",
}).handler(async () => {
	await seedIfNeeded();
	const config = await prisma.appConfig.findUnique({ where: { id: "app" } });
	return buildPublicBootConfig(config);
});
