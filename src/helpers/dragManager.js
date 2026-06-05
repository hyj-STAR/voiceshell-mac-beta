const { screen } = require("electron");

const DRAG_UPDATE_INTERVAL_MS = 32;
const EDGE_MARGIN = 12;

class DragManager {
  constructor() {
    this.isDragging = false;
    this.dragOffset = { x: 0, y: 0 };
    this.mouseTrackingInterval = null;
    this.targetWindow = null;
  }

  setTargetWindow(window) {
    this.targetWindow = window;
  }

  async startWindowDrag() {
    if (!this.targetWindow || this.targetWindow.isDestroyed()) {
      return { success: false, message: "Window not available" };
    }

    try {
      this.isDragging = true;

      // Get current cursor position
      const cursorPos = screen.getCursorScreenPoint();
      const windowPos = this.targetWindow.getPosition();

      // Calculate offset from cursor to window position
      this.dragOffset = {
        x: cursorPos.x - windowPos[0],
        y: cursorPos.y - windowPos[1],
      };

      // Start tracking mouse movements
      this.setupMouseTracking();

      console.log("🖱️ Window drag started");
      return { success: true };
    } catch (error) {
      console.error("Failed to start window drag:", error);
      this.isDragging = false;
      return { success: false, message: error.message };
    }
  }

  async stopWindowDrag() {
    try {
      this.isDragging = false;
      this.stopMouseTracking();
      this.constrainWindowToSafeArea();
      console.log("🖱️ Window drag stopped");
      return { success: true };
    } catch (error) {
      console.error("Failed to stop window drag:", error);
      return { success: false, message: error.message };
    }
  }

  setupMouseTracking() {
    if (this.mouseTrackingInterval) {
      clearInterval(this.mouseTrackingInterval);
    }

    this.mouseTrackingInterval = setInterval(() => {
      if (this.isDragging && this.targetWindow && !this.targetWindow.isDestroyed()) {
        this.updateWindowPosition();
      }
    }, DRAG_UPDATE_INTERVAL_MS);
  }

  updateWindowPosition() {
    try {
      const cursorPos = screen.getCursorScreenPoint();
      const newX = cursorPos.x - this.dragOffset.x;
      const newY = cursorPos.y - this.dragOffset.y;

      // Get screen bounds to keep window visible
      const display = screen.getDisplayNearestPoint(cursorPos);
      const bounds = display.workArea || display.bounds;

      // Get window size for boundary calculations
      const windowBounds = this.targetWindow.getBounds();

      const { x: constrainedX, y: constrainedY } = this.constrainPosition(
        newX,
        newY,
        windowBounds,
        bounds
      );

      this.targetWindow.setPosition(constrainedX, constrainedY);
    } catch (error) {
      console.error("Error updating window position:", error);
      this.stopWindowDrag();
    }
  }

  constrainPosition(x, y, windowBounds, workArea) {
    const minX = workArea.x + EDGE_MARGIN;
    const minY = workArea.y + EDGE_MARGIN;
    const maxX = Math.max(minX, workArea.x + workArea.width - windowBounds.width - EDGE_MARGIN);
    const maxY = Math.max(minY, workArea.y + workArea.height - windowBounds.height - EDGE_MARGIN);

    return {
      x: Math.round(Math.max(minX, Math.min(x, maxX))),
      y: Math.round(Math.max(minY, Math.min(y, maxY))),
    };
  }

  constrainWindowToSafeArea() {
    if (!this.targetWindow || this.targetWindow.isDestroyed()) {
      return;
    }

    const windowBounds = this.targetWindow.getBounds();
    const display = screen.getDisplayNearestPoint({
      x: windowBounds.x + windowBounds.width / 2,
      y: windowBounds.y + windowBounds.height / 2,
    });
    const bounds = display.workArea || display.bounds;
    const { x, y } = this.constrainPosition(windowBounds.x, windowBounds.y, windowBounds, bounds);

    if (x !== windowBounds.x || y !== windowBounds.y) {
      this.targetWindow.setPosition(x, y);
    }
  }

  stopMouseTracking() {
    if (this.mouseTrackingInterval) {
      clearInterval(this.mouseTrackingInterval);
      this.mouseTrackingInterval = null;
    }
  }

  isDragActive() {
    return this.isDragging;
  }

  getDragOffset() {
    return { ...this.dragOffset };
  }

  cleanup() {
    this.stopWindowDrag();
    this.targetWindow = null;
  }
}

module.exports = DragManager;
