import { ehJanelaSecundaria } from '../utils/janelaSecundaria';
import { profileService } from './profileService';
import { getAutoKidsHours, isHourWithinWindow } from './watchLimitsService';

/**
 * 👶 Infantil por horário (Controle Parental): dentro da janela, abrir o app
 * cai direto no primeiro perfil infantil.
 *
 * Só na janela PRINCIPAL. O PiP e o multi-view destacado sobem este mesmo app:
 * abertos por um adulto que já estava usando quando o horário começou, trocavam
 * o perfil da principal por baixo dela, e a própria troca mandava fechar a
 * janela que tinha acabado de abrir. Quem vale ali é o perfil que a abriu.
 */
export function entrarNoInfantilPorHorario(agora: Date = new Date()): void {
    if (ehJanelaSecundaria()) return;
    const janela = getAutoKidsHours();
    if (!janela || !isHourWithinWindow(agora.getHours(), janela)) return;
    const infantil = profileService.getAllProfiles().find(p => p.isKids);
    if (infantil) profileService.setActiveProfile(infantil.id);
}
