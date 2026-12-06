const sizes = { pet: [232, 286], chat: [332, 468], menu: [409, 286], settings: [360, 540] };

function clampPosition(x, y, width, height, area) {
  return {
    x: Math.round(Math.max(area.x, Math.min(x, area.x + area.width - width))),
    y: Math.round(Math.max(area.y, Math.min(y, area.y + area.height - height)))
  };
}

function fitWindow(mode, current, area, previousStageSide) {
  if (!Object.hasOwn(sizes, mode)) return null;
  const width = Math.min(sizes[mode][0], area.width);
  const height = Math.min(sizes[mode][1], area.height);
  const stageWidth = Math.min(sizes.pet[0], width);
  const oldStageWidth = Math.min(sizes.pet[0], current.width);
  const stageX = previousStageSide === 'left' ? current.x : current.x + current.width - oldStageWidth;
  const roomLeft = stageX - area.x;
  const roomRight = area.x + area.width - stageX - stageWidth;
  const stageSide = mode === 'menu' && roomLeft < width - stageWidth && roomRight > roomLeft ? 'left' : 'right';
  const x = stageSide === 'left' ? stageX : stageX + stageWidth - width;
  const y = current.y + current.height - height;
  return { stageSide, bounds: { ...clampPosition(x, y, width, height, area), width, height } };
}

function dragWindow(bounds, start, point, area) {
  return clampPosition(bounds.x + point.x - start.x, bounds.y + point.y - start.y, bounds.width, bounds.height, area);
}

function cursorHits(point, bounds, regions) {
  const x = point.x - bounds.x;
  const y = point.y - bounds.y;
  return regions.some(region => x >= region.x && x < region.x + region.width &&
    y >= region.y && y < region.y + region.height);
}

module.exports = { sizes, fitWindow, dragWindow, cursorHits };
