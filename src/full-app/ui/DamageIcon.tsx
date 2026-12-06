/** League's physical (sword) and magic (wand) damage marks; colour comes from `currentColor`. */
export function DamageIcon({ physical, size = 13 }: { physical: boolean; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 16 16" fill="currentColor" aria-hidden>
    {physical ? <path d="M1 12 11 2l-1 4 5-2-2 5-5 5-4 1 4-5-7 4Zm1-3 6-7 1 1-7 8Z" />
      : <path d="M13.9 1.8c1.6 1.5 1.6 3.9.2 5.4L8 13.3l.7-3.1-3.5 3.5.6-2.1L1 15l2.7-4.9-2 .7 3.8-4-.7-1.6 3.5-.8L11 1.7c.8-.8 2-.7 2.9.1Z" />}
  </svg>;
}
