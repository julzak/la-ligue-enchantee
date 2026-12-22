"use client";

import { Minus, Plus } from "lucide-react";

interface AmountStepperProps {
  /** Montant courant ; 0 = champ vide (en cours de saisie), à ne jamais envoyer. */
  value: number;
  onChange: (value: number) => void;
  /** Nom du joueur, pour les lecteurs d'écran. */
  label: string;
  /** Couleur du montant. */
  className?: string;
}

const btn =
  "w-9 h-9 flex-none flex items-center justify-center text-muted hover:text-white active:bg-white/[0.08] disabled:opacity-30 disabled:hover:text-muted touch-manipulation";

/**
 * Saisie d'une mise : boutons - / + (jamais sous 1) et champ qu'on peut vider
 * pour retaper un montant (retour Pierre 2026-12-22 : forcer « 1 » à chaque
 * frappe obligeait à taper 12 puis effacer le 1). Le parent bloque l'envoi
 * tant qu'un montant vaut 0. Police 16px : iOS ne zoome pas au focus.
 */
export function AmountStepper({ value, onChange, label, className = "text-gold" }: AmountStepperProps) {
  const empty = value < 1;
  return (
    <div className={`flex-none flex items-center rounded-lg overflow-hidden bg-surface-2 border ${empty ? "border-rouge" : "border-white/[0.12] focus-within:border-white/40"}`}>
      <button type="button" onClick={() => onChange(value - 1)} disabled={value <= 1} className={btn} aria-label={`Diminuer la mise sur ${label}`}>
        <Minus className="w-3.5 h-3.5" />
      </button>
      <input
        type="text"
        inputMode="numeric"
        autoComplete="off"
        maxLength={3}
        value={empty ? "" : value}
        onChange={(e) => { if (/^\d*$/.test(e.target.value)) onChange(Number(e.target.value)); }}
        aria-label={`Mise sur ${label}`}
        aria-invalid={empty}
        className={`w-9 h-9 bg-transparent text-center text-base font-bold tabular-nums outline-none ${className}`}
      />
      <button type="button" onClick={() => onChange(value + 1)} className={btn} aria-label={`Augmenter la mise sur ${label}`}>
        <Plus className="w-3.5 h-3.5" />
      </button>
    </div>
  );
}
