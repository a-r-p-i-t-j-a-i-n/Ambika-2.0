import { useSearchParams } from 'react-router-dom';
import { resolveViewingStep, stepCode } from './pfmsDetailModel';

/**
 * The step a Purchase FMS detail page is "viewing": the ?step= the step list
 * added when the user opened the record (e.g. ?step=1.02 from Receive Quote),
 * if this page covers that step; otherwise the page's own step.
 *
 *   const step = usePfmsViewingStep([1, 3], 2);   // → 1..3
 */
export const usePfmsViewingStep = (range, fallback) => {
  const [params] = useSearchParams();
  return resolveViewingStep(params.get('step'), range, fallback);
};

/**
 * Switch the page to another of its steps (sets ?step=1.0X, keeps the other
 * params such as ?fmsTask). Used by Next Step buttons whose target section
 * belongs to a step other than the one being viewed — the page shows that
 * step, then `afterId` (an element id) is scrolled into view.
 *
 *   const goToStep = useGoToPfmsStep();
 *   goToStep(7, 'pi-md-approval');
 */
export const useGoToPfmsStep = () => {
  const [, setParams] = useSearchParams();
  return (step, afterId) => {
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set('step', stepCode(step));
      return next;
    }, { replace: true });
    if (afterId) {
      setTimeout(() => document.getElementById(afterId)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 250);
    }
  };
};

export default usePfmsViewingStep;
