/** Puesta en marcha del crematorio. Backend: services/setup_guide.py */
export interface SetupStep {
    key: string;
    stage: string;
    section: string | null;
    /** required = cuenta para el avance; recommended = ideal, no obliga; later = opcional */
    kind: 'required' | 'recommended' | 'later';
    title: string;
    description: string;
    href: string;
    done: boolean;
    missing: string[];
    /** Lo que la guía puede hacer por el crematorio (backend services/quick_start.py) */
    action: 'quick_start' | 'official_links' | null;
}

export interface SetupProgress {
    steps: SetupStep[];
    stages: { key: string; title: string }[];
    done: number;
    total: number;
    complete: boolean;
}

/** Respuesta para el crematorio: `show` = aviso del inicio, `available` = puede ver la guía */
export interface SetupGuide extends SetupProgress { available: boolean; show: boolean }

/** Etapas que tienen pasos para este plan, con su avance */
export function stagesOf(data: SetupProgress) {
    return data.stages
        .map((stage) => {
            const steps = data.steps.filter((s) => s.stage === stage.key);
            return { ...stage, steps, ready: steps.every((s) => s.done || s.kind !== 'required') };
        })
        .filter((stage) => stage.steps.length > 0);
}

/** Lo primero necesario que falta */
export const nextStep = (data: SetupProgress) => data.steps.find((s) => s.kind === 'required' && !s.done);

export const missingText = (step: SetupStep) => (step.missing.length ? `Falta: ${step.missing.join(', ')}` : '');
