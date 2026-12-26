import XCTest

/// 一次一个手势,坐标从环境变量来(xcodebuild 会把 TEST_RUNNER_ 打头的变量去掉前缀带进来):
/// ZJ_G="x1,y1,x2,y2,按住秒数",单位是点。只给两个数 = 点一下;三个数 = 在原地按住第三个数那么多秒。ZJ_R=left|portrait 是转屏。
final class FingerTests: XCTestCase {
    func testRotate() throws {
        XCUIDevice.shared.orientation = ProcessInfo.processInfo.environment["ZJ_R"] == "left" ? .landscapeLeft : .portrait
        sleep(2)
    }

    func testGesture() throws {
        let g = ProcessInfo.processInfo.environment["ZJ_G"]!.split(separator: ",").map { Double($0)! }
        let app = XCUIApplication(bundleIdentifier: "app.zhujian.notebook")
        app.activate()
        XCTAssertTrue(app.wait(for: .runningForeground, timeout: 60))
        let zero = app.coordinate(withNormalizedOffset: CGVector(dx: 0, dy: 0))
        let a = zero.withOffset(CGVector(dx: g[0], dy: g[1]))
        if g.count == 2 { a.tap() } else if g.count == 3 { a.press(forDuration: g[2]) } else {
            a.press(forDuration: g[4], thenDragTo: zero.withOffset(CGVector(dx: g[2], dy: g[3])), withVelocity: .default, thenHoldForDuration: 0.2)
        }
    }
}
