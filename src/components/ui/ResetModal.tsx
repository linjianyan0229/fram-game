import { useGameStore } from '../../store/useGameStore';
import { ModalFrame, rowStyle } from './uiShared';

export function ResetModal() {
  const activeModal = useGameStore((state) => state.activeModal);
  const setModal = useGameStore((state) => state.setModal);
  const resetGame = useGameStore((state) => state.resetGame);
  if (activeModal !== 'reset') return null;
  return (
    <ModalFrame title="重新开始海岛生活？" onClose={() => setModal(null)}>
      <p>这会清除当前金币、等级、岛屿、建筑、牛羊和库存，并覆盖本机存档。此操作无法撤销。</p>
      <p className="modal-note">重新开始后，你将拥有青草初始岛和 500 金币。</p>
      <div className="trade-actions" style={{ ...rowStyle, marginTop: 18 }}>
        <button type="button" className="wood-button" data-autofocus onClick={() => setModal(null)}>保留牧场</button>
        <button type="button" className="wood-button danger" onClick={resetGame}>确认重置存档</button>
      </div>
    </ModalFrame>
  );
}
