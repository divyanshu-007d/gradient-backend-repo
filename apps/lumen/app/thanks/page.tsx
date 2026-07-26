import Link from 'next/link';

export default function ThanksPage() {
  return (
    <div className="pt-20 text-center">
      <h1 className="font-display text-2xl">Order placed</h1>
      <p className="mt-2 text-sm text-lumen-muted">
        A demo order. No card was charged and nothing will ship.
      </p>
      <Link href="/" className="mt-6 inline-block text-sm underline" data-gradient-id="thanks.back_home">
        Back to Lumen
      </Link>
    </div>
  );
}
