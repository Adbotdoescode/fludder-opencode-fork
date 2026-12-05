import { render } from "solid-js/web"
import { DelegationScene } from "./index"
import { createLabFeed } from "./lab-feed"

const feed = createLabFeed()
render(() => <DelegationScene state={feed.state} />, document.getElementById("root")!)
feed.start()
