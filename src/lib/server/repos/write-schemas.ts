/* eslint-disable @typescript-eslint/no-explicit-any */
// What the browser may write to the question bank, exams and tokens: strict
// shapes plus the exact columns, so an extra key can never reach Prisma.
import { z } from "zod";
import { sanitizeHtml, sanitizeSoal } from "@/lib/cbt/sanitize";
import {
	JawabanSchema,
	ModulSchema,
	SoalSchema,
	TokenUjianSchema,
	TopicSetSchema,
	TopikSchema,
	UjianSchema,
	type Modul,
	type Soal,
	type Topik,
	type Ujian,
} from "@/lib/cbt/types";
import { stringifyJson, toBigInt } from "../db/json";

/** An error whose message is meant for the user. */
export class DataError extends Error {}

/** Strict copy without defaults: a missing field must stay untouched, not be reset. */
function writeSchema(schema: z.ZodObject<any>, overrides: z.ZodRawShape = {}) {
	const shape = Object.entries({ ...schema.shape, ...overrides }).map(([key, field]) => [
		key,
		field instanceof z.ZodDefault ? z.optional(field.removeDefault()) : field,
	]);
	return z.strictObject(Object.fromEntries(shape));
}

const idSchema = z.strictObject({ id: z.string().min(1) });
export const modulWriteSchema = writeSchema(ModulSchema);
export const topikWriteSchema = writeSchema(TopikSchema);
export const soalWriteSchema = writeSchema(SoalSchema, { jawaban: z.array(JawabanSchema.strict()) });
// Ranges are checked by validateUjianForSave, which explains them to the user.
export const ujianWriteSchema = writeSchema(UjianSchema, {
	durasiMenit: z.number(),
	groupIds: z.array(z.string()),
	topicSets: z.array(TopicSetSchema.extend({ jumlah: z.number() }).strict()),
});
export const tokenWriteSchema = writeSchema(TokenUjianSchema);

export function parsePayload(entity: string, schema: z.ZodType, action: string, payload: unknown): any {
	const target = action === "upsert" ? schema : action === "bulkSet" ? z.array(schema) : idSchema;
	const result = target.safeParse(payload);
	if (result.success) return result.data;
	const issue = result.error.issues[0];
	const fields = issue?.code === "unrecognized_keys" ? issue.keys.join(", ") : issue?.path.join(".");
	throw new DataError(`Data ${entity} tidak valid${fields ? ` (${fields})` : ""}. Muat ulang halaman lalu coba lagi.`);
}

export const modulColumns = (item: Modul) => ({
	nama: item.nama,
	aktif: item.aktif,
	mataKuliahId: item.mataKuliahId,
});

export const topikColumns = (item: Topik) => ({
	modulId: item.modulId,
	mataKuliahId: item.mataKuliahId,
	nama: item.nama,
});

export function soalColumns(raw: Soal) {
	const item = sanitizeSoal(raw);
	return {
		data: {
			topikId: item.topikId,
			detail: item.detail,
			tipe: item.tipe,
			kesulitan: item.kesulitan,
			audioFileId: item.audioFileId ?? null,
			audioPlayOnce: item.audioPlayOnce,
			pembahasan: item.pembahasan,
			createdAt: BigInt(item.createdAt),
		},
		jawaban: item.jawaban.map(({ id, detail, benar }) => ({ id, detail, benar })),
	};
}

export const ujianColumns = (item: Ujian) => ({
	nama: item.nama,
	deskripsi: item.deskripsi && sanitizeHtml(item.deskripsi),
	durasiMenit: item.durasiMenit,
	poinBenar: item.poinBenar,
	poinSalah: item.poinSalah,
	poinKosong: item.poinKosong,
	beginAt: toBigInt(item.beginAt),
	endAt: toBigInt(item.endAt),
	tokenAktif: item.tokenAktif,
	ipRange: item.ipRange,
	groupIds: stringifyJson(item.groupIds),
	mataKuliahId: item.mataKuliahId ?? null,
	semesterId: item.semesterId ?? null,
	penawaranId: item.penawaranId ?? null,
	topicSets: stringifyJson(item.topicSets),
	showResult: item.showResult,
	showResultDetail: item.showResultDetail,
	fullscreenWajib: item.fullscreenWajib,
	maxPindahTab: item.maxPindahTab,
	blokirShortcut: item.blokirShortcut,
	mode: item.mode,
	allowCalculator: item.allowCalculator,
	allowNilaiNormal: item.allowNilaiNormal,
});
