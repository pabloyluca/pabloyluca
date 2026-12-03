import AppKit
import CoreGraphics
import Foundation

struct Label: Decodable {
    let environment, channel, external, date, product, note: String
    let units: Int?
    let order, box, boxes: Int
    let vegan: String?
    let removed: [String]
    let officialPickupArtworkPNG: Data? // Únicamente imágenes verificadas por el backend cuando Uber habilite el campo.
}
enum LabelError: Error { case invalid, overflow }
func render() throws {
    guard CommandLine.arguments.count == 4 else { throw LabelError.invalid }
    let label = try JSONDecoder().decode(Label.self, from: Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1])))
    guard (label.environment == "SANDBOX" || (label.environment == "PRODUCCION" && ["PEDIDO DIRECTO / WEB", "VENTA DIRECTA", "UBER EATS", "RAPPI", "DIDI FOOD"].contains(label.channel))), (1...50).contains(label.boxes), (1...label.boxes).contains(label.box),
          let logo = NSImage(contentsOfFile: CommandLine.arguments[2]) else { throw LabelError.invalid }
    // El rollo se alimenta por su lado de 4 pulgadas. PDF usa 72 puntos por pulgada.
    var page = CGRect(x: 0, y: 0, width: 4 * 72, height: 6 * 72)
    guard let ctx = CGContext(URL(fileURLWithPath: CommandLine.arguments[3]) as CFURL, mediaBox: &page, nil) else { throw LabelError.invalid }
    ctx.beginPDFPage(nil)
    NSGraphicsContext.saveGraphicsState()
    defer { NSGraphicsContext.restoreGraphicsState(); ctx.endPDFPage(); ctx.closePDF() }
    NSGraphicsContext.current = NSGraphicsContext(cgContext: ctx, flipped: false)
    ctx.setFillColor(NSColor.white.cgColor); ctx.fill(page)
    // En esta BY-480BT se verificó en papel un margen izquierdo de 21 mm.
    let leftMargin: CGFloat = 21 * 72 / 25.4
    let contentWidth: CGFloat = 207
    ctx.translateBy(x: leftMargin - 18, y: (page.height - 425) / 2)
    logo.draw(in: NSRect(x:18,y:343,width:143,height:65))
    func draw(_ value:String, _ font:CGFloat, _ bold:Bool, _ x:CGFloat, _ top:CGFloat, _ width:CGFloat) -> CGFloat {
        let style = NSMutableParagraphStyle(); style.lineBreakMode = .byWordWrapping
        let attrs:[NSAttributedString.Key:Any] = [.font: bold ? NSFont.boldSystemFont(ofSize:font) : NSFont.systemFont(ofSize:font), .foregroundColor:NSColor.black, .paragraphStyle:style]
        let str = NSAttributedString(string:value,attributes:attrs)
        let height = ceil(str.boundingRect(with:NSSize(width:width,height:1000),options:[.usesLineFragmentOrigin,.usesFontLeading]).height)
        str.draw(with:NSRect(x:x,y:top-height,width:width,height:height),options:[.usesLineFragmentOrigin,.usesFontLeading])
        return top-height
    }
    func rule(_ y:CGFloat) { ctx.setFillColor(NSColor.black.cgColor); ctx.fill(CGRect(x:18,y:y,width:contentWidth,height:1)) }
    if label.environment == "SANDBOX" { _=draw("SANDBOX",12,true,165,389,70) }
    rule(337)
    _=draw(label.channel,12,true,18,328,contentWidth)
    // El POS admite hasta 80 caracteres. Mantener el folio completo sobre el número del pedido.
    var folioSize: CGFloat = 34
    let folio = label.external as NSString
    while folioSize > 8 {
        let textWidth = folio.size(withAttributes: [.font:NSFont.boldSystemFont(ofSize:folioSize)]).width
        if textWidth <= contentWidth { break }
        folioSize -= 1
    }
    if folioSize == 8 {
        let str = String(label.external)
        let rows = stride(from: 0, to: str.count, by: 32).map { String(str.dropFirst($0).prefix(32)) }
        let attrs: [NSAttributedString.Key:Any] = [.font:NSFont.monospacedSystemFont(ofSize:10, weight:.bold), .foregroundColor:NSColor.black]
        guard rows.count <= 3 else { throw LabelError.overflow }
        for (index, row) in rows.enumerated() {
            (row as NSString).draw(at:NSPoint(x:18,y:296 - CGFloat(index)*13),withAttributes:attrs)
        }
    } else {
        _=draw(label.external,folioSize,true,18,310,contentWidth)
    }
    _=draw("Pedido P&L #"+String(label.order),12,false,18,265,contentWidth)
    rule(241)
    let bottom = draw(label.product,22,true,18,230,contentWidth)
    var lines:[String] = []
    if label.vegan != nil { lines.append("QUESO VEGANO" + (label.vegan == "swap" ? " · SIN MOZZARELLA" : "")) }
    if !label.removed.isEmpty { lines.append("Sin " + label.removed.joined(separator:", ")) }
    if !label.note.isEmpty { lines.append(label.note) }
    var size:CGFloat = 13
    var info = lines.joined(separator:"\n")
    while size > 7 {
        let bounds = (info as NSString).boundingRect(with:NSSize(width:contentWidth-4,height:1000),options:[.usesLineFragmentOrigin,.usesFontLeading],attributes:[.font:NSFont.boldSystemFont(ofSize:size)])
        if ceil(bounds.height) <= bottom-92 { break }; size -= 1
    }
    if label.units != nil {
        let measured = (info as NSString).boundingRect(with:NSSize(width:contentWidth,height:1000),options:[.usesLineFragmentOrigin,.usesFontLeading],attributes:[.font:NSFont.boldSystemFont(ofSize:size)])
        if ceil(measured.height)>bottom-90 {
            info = "Consulta el detalle por pizza en la comanda."
            size = 13
        }
    }
    if draw(info,size,true,18,bottom-8,contentWidth) < 79 { throw LabelError.overflow }
    if let bytes = label.officialPickupArtworkPNG {
        guard bytes.count <= 100_000, bytes.starts(with:[137,80,78,71,13,10,26,10]),
              let art=NSImage(data:bytes), art.size.width>0, art.size.height>0, bottom-90 >= 74 else { throw LabelError.invalid }
        let available = draw("",size,false,18,bottom-8,contentWidth)
        let used = (info as NSString).boundingRect(with:NSSize(width:contentWidth,height:1000),options:[.usesLineFragmentOrigin,.usesFontLeading],attributes:[.font:NSFont.boldSystemFont(ofSize:size)]).height
        guard available-ceil(used)>151 else { throw LabelError.overflow }
        let scale=min(70/art.size.width,70/art.size.height)
        art.draw(in:NSRect(x:18,y:77,width:art.size.width*scale,height:art.size.height*scale))
    }
    rule(72)
    let footer = (label.units ?? 0) > 1 ? "Pedido · "+String(label.units!)+" pizzas" : "Caja "+String(label.box)+" de "+String(label.boxes)
    _=draw(footer,19,true,18,63,contentWidth)
    let fmt=ISO8601DateFormatter(); fmt.formatOptions=[.withInternetDateTime,.withFractionalSeconds]
    guard let date=fmt.date(from:label.date) ?? ISO8601DateFormatter().date(from:label.date) else { throw LabelError.invalid }
    let display=DateFormatter(); display.locale=Locale(identifier:"es_MX");display.timeZone=TimeZone(identifier:"America/Cancun");display.dateFormat="dd/MM/yyyy · HH:mm"
    _=draw(display.string(from:date)+" · Cancún",11,false,18,32,contentWidth)
}
do {try render()} catch {fputs("Etiqueta inválida o excede el área imprimible.\n",stderr);exit(1)}
