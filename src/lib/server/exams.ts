/* eslint-disable @typescript-eslint/no-explicit-any */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { prisma } from "@/lib/server/db/prisma";

import { seedIfNeeded } from "@/lib/server/db/auth";
import { akhirHari, aturZona, awalHari, tanggalDari } from "@/lib/cbt/time";
import type { PublicExamSchedule } from "@/lib/cbt/types";

export const getTodaysExamsServer = createServerFn({ method: "GET" }).handler(
	async () => {
		await seedIfNeeded();
		// "Hari ini" mengikuti zona kampus yang dipilih.
		aturZona((await prisma.appConfig.findUnique({ where: { id: "app" }, select: { zonaWaktu: true } }))?.zonaWaktu);
		const hariIni = tanggalDari(Date.now());
		const startOfDay = awalHari(hariIni);
		const endOfDay = akhirHari(hariIni) - 1;

		const ujianList = await prisma.ujian.findMany({
					where: {
						status: "published",
				OR: [
					{
						beginAt: {
							gte: BigInt(startOfDay),
							lte: BigInt(endOfDay),
						},
					},
					{
						endAt: {
							gte: BigInt(startOfDay),
							lte: BigInt(endOfDay),
						},
					},
					{
						beginAt: { lte: BigInt(startOfDay) },
						endAt: { gte: BigInt(endOfDay) },
					},
				],
			},
			orderBy: { beginAt: "asc" },
		});

		const schedule = (row: (typeof ujianList)[number]): PublicExamSchedule => ({
			id: row.id,
			nama: row.nama,
			beginAt: row.beginAt ? Number(row.beginAt) : undefined,
			endAt: row.endAt ? Number(row.endAt) : undefined,
			durasiMenit: row.durasiMenit,
			groupIds: JSON.parse(row.groupIds) as string[],
		});
		const online = ujianList.filter((u) => u.mode === "online").map(schedule);
		const offline = ujianList.filter((u) => u.mode === "offline").map(schedule);

		const groupNames = await prisma.unitAkademik.findMany({ select: { id: true, nama: true } });
		const groupsMap = Object.fromEntries(groupNames.map((g: any) => [g.id, g.nama]));

		
		const serverTime = Date.now();

		return { ok: true as const, online, offline, groupsMap, serverTime };
	},
);
