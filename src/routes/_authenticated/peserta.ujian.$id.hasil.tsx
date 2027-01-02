import { useCallback, useEffect, useState } from "react";
import { createFileRoute, Link, useNavigate, useParams } from "@tanstack/react-router";
import { AudioPlayer } from "@/components/cbt/AudioPlayer";
import { RichView } from "@/components/cbt/RichEditor";
import { Button } from "@/components/ui/button";
import { useAuthStore } from "@/lib/cbt/auth-store";
import { getParticipantSessionState, hydrateRepos, invalidateReposCache, refreshRepos, sesiPesertaRepo, soalBySessionId, ujianRepo } from "@/lib/cbt/repos";
import type { SesiSnapshot, TipeSoal } from "@/lib/cbt/types";
import { jawabanBenar, statusNilai } from "@/lib/cbt/scoring";
import { isClosedByDeadline } from "@/lib/cbt/state-machines";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import { StatusBadge } from "@/components/cbt/StatusBadge";

export const Route = createFileRoute("/_authenticated/peserta/ujian/$id/hasil")(
	{
		beforeLoad: refreshRepos,
		component: HasilPeserta,
	},
);

/** Jawaban sudah terkumpul, tetapi nilainya belum sempat diterima dari server. */
function NilaiBelumDimuat({ onLoaded }: { onLoaded: () => void }) {
	const [gagal, setGagal] = useState(false);
	const muat = useCallback(() => {
		setGagal(false);
		invalidateReposCache();
		hydrateRepos().then(onLoaded, () => setGagal(true));
	}, [onLoaded]);
	useEffect(muat, [muat]);
	return (
		<div className="space-y-3 border-t pt-6" role="status">
			<h2 className="text-heading font-medium text-foreground">Jawaban Anda sudah terkumpul</h2>
			<p className="text-body text-muted-foreground">
				{gagal ? "Nilainya belum dapat dimuat. Periksa koneksi lalu coba lagi." : "Memuat nilai..."}
			</p>
			{gagal && <Button variant="outline" onClick={muat}>Coba lagi</Button>}
		</div>
	);
}

const TIPE_SOAL: Record<TipeSoal, string> = {
	pg: "Pilihan ganda", multi: "Pilihan ganda, boleh lebih dari satu jawaban", bs: "Benar atau salah", essay: "Esai",
};

const PERIKSA_DIBUKA_MS = 10_000;

/** Pengawas dapat menambah waktu setelah sesi ditutup karena waktu habis; layar ini lalu kembali ke soal. */
function useLanjutkanBilaDibuka(sesi: SesiSnapshot | undefined) {
	const navigate = useNavigate();
	// Sudah dibuka lagi sebelum halaman ini dimuat: server tetap ditanya dulu, sebab data di layar bisa sudah lama.
	const sudahDibuka = sesi?.status === "sedang";
	const sesiId = sesi && (sudahDibuka || isClosedByDeadline(sesi)) ? sesi.id : undefined;
	const ujianId = sesi?.ujianId;
	useEffect(() => {
		if (!sesiId || !ujianId) return;
		let aktif = true;
		let memeriksa = false;
		const periksa = async () => {
			if (memeriksa) return;
			memeriksa = true;
			try {
				const result = await getParticipantSessionState(sesiId);
				if (!aktif || !result.ok || result.sesi.status !== "sedang") return;
				invalidateReposCache();
				await hydrateRepos();
				if (!aktif) return;
				if (!sudahDibuka) toast.success("Pengawas menambah waktu Anda. Ujian dilanjutkan.");
				navigate({ to: "/peserta/ujian/$id/kerjakan", params: { id: ujianId } });
			} catch {
				// Pemeriksaan berikutnya mencoba lagi.
			} finally {
				memeriksa = false;
			}
		};
		if (sudahDibuka) void periksa();
		const timer = setInterval(periksa, PERIKSA_DIBUKA_MS);
		return () => {
			aktif = false;
			clearInterval(timer);
		};
	}, [sesiId, ujianId, sudahDibuka, navigate]);
}

function HasilPeserta() {
	const [, setDimuat] = useState(0);
	const nilaiDimuat = useCallback(() => setDimuat((n) => n + 1), []);
	const { id } = useParams({ from: "/_authenticated/peserta/ujian/$id/hasil" });
	const user = useAuthStore((s) => s.user)!;
	const ujian = ujianRepo.byId(id);
	const milikSaya = sesiPesertaRepo.all().filter((s) => s.ujianId === id && s.pesertaId === user.id);
	const sesi = milikSaya.find((s) => s.status === "selesai");
	useLanjutkanBilaDibuka(sesi ?? milikSaya.find((s) => s.status === "sedang"));

	if (!ujian || !sesi) {
		return (
			<div className="mx-auto flex min-h-[60vh] max-w-sm flex-col items-center justify-center gap-4 px-4 text-center">
				<h1 className="text-heading font-medium text-foreground">Hasil tidak ditemukan</h1>
				<p className="text-ui text-muted-foreground">
					Ujian ini mungkin belum Anda selesaikan atau datanya tidak valid.
				</p>
				<Button asChild className="w-full">
					<Link to="/peserta">Kembali ke daftar ujian</Link>
				</Button>
			</div>
		);
	}

	const maxScore = sesi.maxSkor || 100; // fallback just in case
	const currentScore = sesi.skorTotal || 0;
	const pct = Math.round((currentScore / maxScore) * 100);

	const totalQuestions = sesi.soalIds.length;
	const menunggu = sesi.esaiBelumDinilai ?? 0;

	return (
		<div className="mx-auto w-full max-w-4xl space-y-8 px-4 py-8 sm:px-6">
			<Link to="/peserta" className="inline-flex text-ui text-muted-foreground hover:text-foreground">
				← Kembali ke daftar ujian
			</Link>

			<section className="space-y-6 rounded-lg border bg-card p-6 sm:p-8">
				<div className="space-y-1">
					<h1 className="text-title font-medium tracking-tight text-foreground">{ujian.nama}</h1>
					<p className="text-ui text-muted-foreground">Hasil pengerjaan ujian</p>
				</div>

				{ujian.showResult && sesi.esaiBelumDinilai === undefined ? (
					<NilaiBelumDimuat onLoaded={nilaiDimuat} />
				) : ujian.showResult ? (
					<>
						<div className="flex flex-wrap items-baseline gap-x-6 gap-y-2">
							<p className="text-6xl font-semibold tabular-nums text-foreground">{currentScore}</p>
							<p className="text-body text-muted-foreground tabular-nums">
								{menunggu > 0 ? `dari ${maxScore}, nilai sementara` : `dari ${maxScore} (${pct}%)`}
							</p>
							{menunggu > 0 && <StatusBadge tone="warn">{statusNilai(menunggu)}</StatusBadge>}
						</div>
						<dl className="grid grid-cols-1 gap-4 border-t pt-6 sm:grid-cols-3">
							<div>
								<dt className="text-label text-muted-foreground">Jumlah soal</dt>
								<dd className="text-heading font-medium tabular-nums">{totalQuestions}</dd>
							</div>
							<div>
								<dt className="text-label text-muted-foreground">Benar (objektif)</dt>
								<dd className="text-heading font-medium tabular-nums">{sesi.jumlahBenar ?? "-"}</dd>
							</div>
							<div>
								<dt className="text-label text-muted-foreground">Durasi pengerjaan</dt>
								<dd className="text-heading font-medium tabular-nums">
									{sesi.mulaiAt && sesi.selesaiAt ? Math.max(1, Math.round((sesi.selesaiAt - sesi.mulaiAt) / 60000)) : 0} menit
								</dd>
							</div>
						</dl>
					</>
				) : (
					<div className="space-y-1 border-t pt-6">
						<h2 className="text-heading font-medium text-foreground">Nilai tidak ditampilkan</h2>
						<p className="text-body text-muted-foreground">
							Nilai baru dapat dilihat setelah ujian berakhir untuk semua peserta, bila penyelenggara menampilkannya.
						</p>
					</div>
				)}
			</section>

			{ujian.showResult && ujian.showResultDetail && (
				<section className="space-y-6">
					<h2 className="text-heading font-medium text-foreground">Pembahasan soal</h2>

					<div className="space-y-6">
						{sesi.jawaban.map((j, i) => {
							const soal = soalBySessionId(sesi.id, j.soalId);

							if (!soal) {
								return (
									<div key={i} className="rounded-lg border border-dashed p-6 text-center text-ui text-muted-foreground">
										Soal nomor {i + 1} tidak tersedia lagi di bank soal.
									</div>
								);
							}

							const isEssay = soal.tipe === "essay";
							const correct = jawabanBenar(soal, j.jawabanIds);

							return (
								<article key={i} className="overflow-hidden rounded-lg border bg-card">
									<header className="flex flex-wrap items-center justify-between gap-3 border-b bg-muted px-6 py-3">
										<p className="text-ui font-medium text-foreground">
											Soal {i + 1} ·{" "}
											<span className="font-normal text-muted-foreground">
												{TIPE_SOAL[soal.tipe]}
											</span>
										</p>
										{isEssay ? (
											<StatusBadge>{typeof j.skor === "number" ? `Dinilai: ${j.skor} poin` : "Belum dinilai"}</StatusBadge>
										) : correct ? (
											<StatusBadge tone="active">Benar</StatusBadge>
										) : (
											<StatusBadge tone="danger">Salah</StatusBadge>
										)}
									</header>

									<div className="space-y-6 p-6">
										<div className="prose prose-slate max-w-none text-foreground dark:prose-invert">
											<RichView html={soal.detail} />
										</div>

										{soal.audioFileId && (
											<div className="max-w-md">
												<AudioPlayer fileId={soal.audioFileId} playOnce={false} />
											</div>
										)}

										{soal.tipe === "essay" ? (
											<div className="rounded-lg border bg-muted p-4">
												<p className="mb-2 text-label text-muted-foreground">Jawaban Anda</p>
												{/* jawabanEssay adalah plain text dari Textarea — render
												    sebagai teks (bukan HTML) agar karakter <, &, dan baris
												    baru tampil apa adanya dan tidak diparse sebagai markup. */}
												{j.jawabanEssay?.trim() ? (
													<p className="whitespace-pre-wrap text-foreground">{j.jawabanEssay}</p>
												) : (
													<em className="text-muted-foreground">(Kosong)</em>
												)}
											</div>
										) : (
											<ul className="space-y-3">
												{soal.jawaban.map((opt, optIndex) => {
													const isUserChoice = j.jawabanIds.includes(opt.id);
													const isCorrectOption = opt.benar;
													const optLetter = String.fromCharCode(65 + optIndex);

													return (
														<li
															key={opt.id}
															className={cn(
																"flex items-start gap-4 rounded-lg border p-4",
																isCorrectOption
																	? "border-2 border-primary bg-primary/10"
																	: isUserChoice
																		? "border-2 border-destructive bg-destructive/10"
																		: "border-foreground/30 bg-card",
															)}
														>
															<span
																className={cn(
																	"flex h-8 w-8 shrink-0 items-center justify-center rounded-md border text-ui font-semibold",
																	isCorrectOption
																		? "border-primary bg-primary text-primary-foreground"
																		: isUserChoice
																			? "border-destructive bg-destructive text-destructive-foreground"
																			: "border-foreground/30 bg-muted text-muted-foreground",
																)}
															>
																{optLetter}
															</span>
															<div className="prose prose-slate min-w-0 flex-1 pt-1 max-w-none prose-p:my-0 dark:prose-invert">
																<RichView html={opt.detail} />
															</div>
															{(isCorrectOption || isUserChoice) && (
																<div className="flex shrink-0 flex-col items-end gap-1 text-label font-medium">
																	{isCorrectOption && <span className="text-primary">Kunci jawaban</span>}
																	{isUserChoice && (
																		<span className={isCorrectOption ? "text-primary" : "text-destructive"}>
																			Jawaban Anda
																		</span>
																	)}
																</div>
															)}
														</li>
													);
												})}
											</ul>
										)}

										{soal.pembahasan && (
											<div className="space-y-2 rounded-lg border-l-2 border-primary bg-muted p-4">
												<h3 className="text-ui font-medium text-foreground">Pembahasan</h3>
												<div className="prose prose-slate max-w-none text-foreground dark:prose-invert">
													<RichView html={soal.pembahasan} />
												</div>
											</div>
										)}
									</div>
								</article>
							);
						})}
					</div>
				</section>
			)}

			<div className="flex justify-center">
				<Button asChild size="lg">
					<Link to="/peserta">Kembali ke daftar ujian</Link>
				</Button>
			</div>
		</div>
	);
}
